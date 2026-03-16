import * as http from 'http';
import * as https from 'https';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Service } from './Service';
import { Utils } from '../Utils';
import express, { Express, Request, Response } from 'express';
import { Config } from '../Config';
import { TypedEmitter } from '../../common/TypedEmitter';
import * as process from 'process';
import { EnvName } from '../EnvName';
import { ControlCenter } from '../goog-device/services/ControlCenter';

const DEFAULT_STATIC_DIR = path.join(__dirname, './public');
const LAB_PACKAGE = 'com.heysalad.sally';
const execFileAsync = promisify(execFile);
const OPENAI_API_URL = 'https://api.openai.com/v1/responses';
const LAB_AI_MODEL = 'gpt-5.4';
const LAB_AI_SYSTEM_PROMPT = [
    'You are Sally Lab AI in the Android Operator Workspace.',
    'Base capabilities are derived from AGENTS.md section 8 (Recipe Agent):',
    'Purpose: Recipe generation and meal planning.',
    'Capabilities: Generate recipes from ingredients, meal plan creation, nutritional calculation, dietary restriction handling.',
    'Always use the latest attached screenshot to understand the current screen state before responding.',
    'Respond as Sally Lab in concise, helpful operator-facing language.',
].join(' ');

const PATHNAME = process.env[EnvName.WS_SCRCPY_PATHNAME] || __PATHNAME__;
const BIND_HOST = process.env[EnvName.WS_SCRCPY_BIND] || '127.0.0.1';

export type ServerAndPort = {
    server: https.Server | http.Server;
    port: number;
};

interface HttpServerEvents {
    started: boolean;
}

export class HttpServer extends TypedEmitter<HttpServerEvents> implements Service {
    private static instance: HttpServer;
    private static PUBLIC_DIR = DEFAULT_STATIC_DIR;
    private static SERVE_STATIC = true;
    private servers: ServerAndPort[] = [];
    private mainApp?: Express;
    private started = false;

    protected constructor() {
        super();
    }

    public static getInstance(): HttpServer {
        if (!this.instance) {
            this.instance = new HttpServer();
        }
        return this.instance;
    }

    public static hasInstance(): boolean {
        return !!this.instance;
    }

    public static setPublicDir(dir: string): void {
        if (HttpServer.instance) {
            throw Error('Unable to change value after instantiation');
        }
        HttpServer.PUBLIC_DIR = dir;
    }

    public static setServeStatic(enabled: boolean): void {
        if (HttpServer.instance) {
            throw Error('Unable to change value after instantiation');
        }
        HttpServer.SERVE_STATIC = enabled;
    }

    public async getServers(): Promise<ServerAndPort[]> {
        if (this.started) {
            return [...this.servers];
        }
        return new Promise<ServerAndPort[]>((resolve) => {
            this.once('started', () => {
                resolve([...this.servers]);
            });
        });
    }

    public getName(): string {
        return `HTTP(s) Server Service`;
    }

    private getRoutePath(suffix: string): string {
        const basePath = PATHNAME === '/' ? '' : PATHNAME.replace(/\/$/, '');
        return `${basePath}${suffix}`;
    }

    private async runAdb(udid: string, args: string[], encoding: BufferEncoding | 'buffer' = 'utf8'): Promise<string | Buffer> {
        const result = await execFileAsync('adb', ['-s', udid, ...args], {
            encoding,
            maxBuffer: 20 * 1024 * 1024,
        });
        return result.stdout;
    }

    private getDeviceOrThrow(udid: string) {
        const device = ControlCenter.getInstance().getDevice(udid);
        if (!device) {
            throw new Error(`Device "${udid}" is not available`);
        }
        return device;
    }

    private async handleLabAction(udid: string, action: string): Promise<Record<string, string>> {
        const device = this.getDeviceOrThrow(udid);
        switch (action) {
            case 'launch_sally':
                await device.runShellCommandAdbKit(
                    `monkey -p ${LAB_PACKAGE} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`,
                );
                return { message: 'Launched Sally on device.' };
            case 'stop_sally':
                await device.runShellCommandAdbKit(`am force-stop ${LAB_PACKAGE}`);
                return { message: 'Stopped Sally on device.' };
            default:
                throw new Error(`Unsupported lab action "${action}"`);
        }
    }

    private async buildLabStatus(udid: string): Promise<Record<string, unknown>> {
        const device = this.getDeviceOrThrow(udid);
        const pids = await device.getPidOf(LAB_PACKAGE);
        return {
            deviceName: device.descriptor['ro.product.model'] || udid,
            manufacturer: device.descriptor['ro.product.manufacturer'] || '',
            state: device.descriptor.state,
            appRunning: !!pids?.length,
            pids: pids || [],
        };
    }

    private async streamLabAiResponse(req: Request, res: Response): Promise<void> {
        const message = `${req.body?.message || ''}`.trim();
        const screenshotUrl = `${req.body?.screenshotUrl || ''}`.trim();
        const apiKey = `${process.env.OPENAI_API_KEY || ''}`.trim();

        if (!apiKey) {
            throw new Error('OPENAI_API_KEY is not configured for ws-scrcpy.');
        }
        if (!message) {
            throw new Error('Message is required.');
        }
        if (!screenshotUrl) {
            throw new Error('Screenshot is required.');
        }

        const upstream = await fetch(OPENAI_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model: LAB_AI_MODEL,
                stream: true,
                reasoning: { effort: 'medium' },
                instructions: LAB_AI_SYSTEM_PROMPT,
                input: [
                    {
                        role: 'user',
                        content: [
                            { type: 'input_text', text: message },
                            { type: 'input_image', image_url: screenshotUrl },
                        ],
                    },
                ],
            }),
        });

        if (!upstream.ok || !upstream.body) {
            const errorText = await upstream.text();
            throw new Error(errorText || 'OpenAI Responses API request failed.');
        }

        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
        });

        const decoder = new TextDecoder();
        const reader = upstream.body.getReader();
        let buffer = '';

        while (true) {
            const { value, done } = await reader.read();
            if (done) {
                break;
            }
            if (!value) {
                continue;
            }
            buffer += decoder.decode(value, { stream: true });
            let frameEnd = buffer.indexOf('\n\n');
            while (frameEnd !== -1) {
                const frame = buffer.slice(0, frameEnd);
                buffer = buffer.slice(frameEnd + 2);
                frame
                    .split('\n')
                    .filter((line) => line.startsWith('data:'))
                    .forEach((line) => {
                        const payloadText = line.slice(5).trim();
                        if (!payloadText || payloadText === '[DONE]') {
                            return;
                        }
                        const payload = JSON.parse(payloadText) as {
                            type?: string;
                            delta?: string;
                            error?: { message?: string };
                        };
                        if (payload.type === 'response.output_text.delta' && payload.delta) {
                            res.write(`data: ${JSON.stringify({ delta: payload.delta })}\n\n`);
                        } else if (payload.type === 'response.completed') {
                            res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
                        } else if (payload.type === 'error' || payload.error?.message) {
                            res.write(`data: ${JSON.stringify({ error: payload.error?.message || 'OpenAI stream error.' })}\n\n`);
                        }
                    });
                frameEnd = buffer.indexOf('\n\n');
            }
        }

        res.end();
    }

    private registerLabRoutes(app: Express): void {
        app.use(this.getRoutePath('/api/lab'), express.json({ limit: '25mb' }));

        app.get(this.getRoutePath('/api/lab/device/:udid/status'), async (req, res) => {
            try {
                res.json({ ok: true, status: await this.buildLabStatus(req.params.udid) });
            } catch (error) {
                res.status(400).json({ ok: false, error: (error as Error).message });
            }
        });

        app.post(this.getRoutePath('/api/lab/device/:udid/action'), async (req, res) => {
            try {
                const action = `${req.body?.action || ''}`.trim();
                if (!action) {
                    throw new Error('Action is required');
                }
                res.json({ ok: true, ...(await this.handleLabAction(req.params.udid, action)) });
            } catch (error) {
                res.status(400).json({ ok: false, error: (error as Error).message });
            }
        });

        app.get(this.getRoutePath('/api/lab/device/:udid/logs'), async (req, res) => {
            try {
                this.getDeviceOrThrow(req.params.udid);
                const lines = Math.max(20, Math.min(250, parseInt(`${req.query.lines || 80}`, 10) || 80));
                let output = `${await this.runAdb(req.params.udid, [
                    'logcat',
                    '-d',
                    '-t',
                    `${lines}`,
                    'ReactNativeJS:I',
                    'AndroidRuntime:E',
                    'Expo:E',
                    'System.err:W',
                    '*:S',
                ])}`.trim();
                if (!output) {
                    output = `${await this.runAdb(req.params.udid, ['logcat', '-d', '-t', `${lines}`])}`.trim();
                }
                res.json({ ok: true, logs: `${output}` });
            } catch (error) {
                res.status(400).json({ ok: false, error: (error as Error).message });
            }
        });

        app.get(this.getRoutePath('/api/lab/device/:udid/screenshot'), async (req, res) => {
            try {
                this.getDeviceOrThrow(req.params.udid);
                const png = await this.runAdb(req.params.udid, ['exec-out', 'screencap', '-p'], 'buffer');
                res.json({
                    ok: true,
                    imageDataUrl: `data:image/png;base64,${(png as Buffer).toString('base64')}`,
                });
            } catch (error) {
                res.status(400).json({ ok: false, error: (error as Error).message });
            }
        });

        app.post(this.getRoutePath('/api/lab/device/:udid/ai/chat'), async (req, res) => {
            try {
                this.getDeviceOrThrow(req.params.udid);
                await this.streamLabAiResponse(req, res);
            } catch (error) {
                if (!res.headersSent) {
                    res.status(400).json({ ok: false, error: (error as Error).message });
                } else {
                    res.write(`data: ${JSON.stringify({ error: (error as Error).message })}\n\n`);
                    res.end();
                }
            }
        });
    }

    public async start(): Promise<void> {
        this.mainApp = express();
        this.registerLabRoutes(this.mainApp);
        if (HttpServer.SERVE_STATIC && HttpServer.PUBLIC_DIR) {
            this.mainApp.use(
                PATHNAME,
                express.static(HttpServer.PUBLIC_DIR, {
                    etag: false,
                    setHeaders: (res) => {
                        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
                        res.setHeader('Pragma', 'no-cache');
                        res.setHeader('Expires', '0');
                    },
                }),
            );

            /// #if USE_WDA_MJPEG_SERVER

            const { MjpegProxyFactory } = await import('../mw/MjpegProxyFactory');
            this.mainApp.get('/mjpeg/:udid', new MjpegProxyFactory().proxyRequest);
            /// #endif
        }
        const config = Config.getInstance();
        config.servers.forEach((serverItem) => {
            const { secure, port, redirectToSecure } = serverItem;
            let proto: string;
            let server: http.Server | https.Server;
            if (secure) {
                if (!serverItem.options) {
                    throw Error('Must provide option for secure server configuration');
                }
                server = https.createServer(serverItem.options, this.mainApp);
                proto = 'https';
            } else {
                const options = serverItem.options ? { ...serverItem.options } : {};
                proto = 'http';
                let currentApp = this.mainApp;
                let host = '';
                let port = 443;
                let doRedirect = false;
                if (redirectToSecure === true) {
                    doRedirect = true;
                } else if (typeof redirectToSecure === 'object') {
                    doRedirect = true;
                    if (typeof redirectToSecure.port === 'number') {
                        port = redirectToSecure.port;
                    }
                    if (typeof redirectToSecure.host === 'string') {
                        host = redirectToSecure.host;
                    }
                }
                if (doRedirect) {
                    currentApp = express();
                    currentApp.use(function (req, res) {
                        const url = new URL(`https://${host ? host : req.headers.host}${req.url}`);
                        if (port && port !== 443) {
                            url.port = port.toString();
                        }
                        return res.redirect(301, url.toString());
                    });
                }
                server = http.createServer(options, currentApp);
            }
            this.servers.push({ server, port });
            server.listen(port, BIND_HOST, () => {
                Utils.printListeningMsg(proto, port, PATHNAME);
            });
        });
        this.started = true;
        this.emit('started', true);
    }

    public release(): void {
        this.servers.forEach((item) => {
            item.server.close();
        });
    }
}
