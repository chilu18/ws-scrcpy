import { BaseClient } from '../../client/BaseClient';
import { ParamsStreamScrcpy } from '../../../types/ParamsStreamScrcpy';
import { GoogMoreBox } from '../toolbox/GoogMoreBox';
import { GoogToolBox } from '../toolbox/GoogToolBox';
import VideoSettings from '../../VideoSettings';
import Point from '../../Point';
import MotionEvent from '../../MotionEvent';
import Size from '../../Size';
import Position from '../../Position';
import { ControlMessage } from '../../controlMessage/ControlMessage';
import { TouchControlMessage } from '../../controlMessage/TouchControlMessage';
import { ClientsStats, DisplayCombinedInfo } from '../../client/StreamReceiver';
import { CommandControlMessage } from '../../controlMessage/CommandControlMessage';
import Util from '../../Util';
import FilePushHandler from '../filePush/FilePushHandler';
import DragAndPushLogger from '../DragAndPushLogger';
import { KeyEventListener, KeyInputHandler } from '../KeyInputHandler';
import { KeyCodeControlMessage } from '../../controlMessage/KeyCodeControlMessage';
import { BasePlayer, PlayerClass } from '../../player/BasePlayer';
import GoogDeviceDescriptor from '../../../types/GoogDeviceDescriptor';
import { ConfigureScrcpy } from './ConfigureScrcpy';
import { DeviceTracker } from './DeviceTracker';
import { ControlCenterCommand } from '../../../common/ControlCenterCommand';
import { html } from '../../ui/HtmlTag';
import {
    FeaturedInteractionHandler,
    InteractionHandlerListener,
} from '../../interactionHandler/FeaturedInteractionHandler';
import DeviceMessage from '../DeviceMessage';
import { DisplayInfo } from '../../DisplayInfo';
import { Attribute } from '../../Attribute';
import { HostTracker } from '../../client/HostTracker';
import { ACTION } from '../../../common/Action';
import { StreamReceiverScrcpy } from './StreamReceiverScrcpy';
import { ParamsDeviceTracker } from '../../../types/ParamsDeviceTracker';
import { ScrcpyFilePushStream } from '../filePush/ScrcpyFilePushStream';
import S10PrismWhiteFramePNG from '../../../public/device-kits/samsung-galaxy-s10-plus/Device/Samsung Galaxy S10+ Prism White.png';
import S10PrismBlackFramePNG from '../../../public/device-kits/samsung-galaxy-s10-plus/Device/Samsung Galaxy S10+ Prism Black.png';

type StartParams = {
    udid: string;
    playerName?: string;
    player?: BasePlayer;
    fitToScreen?: boolean;
    videoSettings?: VideoSettings;
};

const TAG = '[StreamClientScrcpy]';

export class StreamClientScrcpy
    extends BaseClient<ParamsStreamScrcpy, never>
    implements KeyEventListener, InteractionHandlerListener
{
    public static ACTION = 'stream';
    private static players: Map<string, PlayerClass> = new Map<string, PlayerClass>();

    private controlButtons?: HTMLElement;
    private deviceName = '';
    private clientId = -1;
    private clientsCount = -1;
    private joinedStream = false;
    private requestedVideoSettings?: VideoSettings;
    private touchHandler?: FeaturedInteractionHandler;
    private moreBox?: GoogMoreBox;
    private player?: BasePlayer;
    private filePushHandler?: FilePushHandler;
    private fitToScreen?: boolean;
    private readonly streamReceiver: StreamReceiverScrcpy;
    private labStatusNode?: HTMLElement;
    private chatThreadNode?: HTMLElement;
    private labPromptNode?: HTMLTextAreaElement;
    private deviceNameNode?: HTMLElement;
    private deviceSerialNode?: HTMLElement;
    private modelSelectNode?: HTMLSelectElement;
    private themeToggleNode?: HTMLButtonElement;
    private infoValueNodes: Record<string, HTMLElement> = {};

    public static registerPlayer(playerClass: PlayerClass): void {
        if (playerClass.isSupported()) {
            this.players.set(playerClass.playerFullName, playerClass);
        }
    }

    public static getPlayers(): PlayerClass[] {
        return Array.from(this.players.values());
    }

    private static getPlayerClass(playerName: string): PlayerClass | undefined {
        let playerClass: PlayerClass | undefined;
        for (const value of StreamClientScrcpy.players.values()) {
            if (value.playerFullName === playerName || value.playerCodeName === playerName) {
                playerClass = value;
            }
        }
        return playerClass;
    }

    public static createPlayer(playerName: string, udid: string, displayInfo?: DisplayInfo): BasePlayer | undefined {
        const playerClass = this.getPlayerClass(playerName);
        if (!playerClass) {
            return;
        }
        return new playerClass(udid, displayInfo);
    }

    public static getFitToScreen(playerName: string, udid: string, displayInfo?: DisplayInfo): boolean {
        const playerClass = this.getPlayerClass(playerName);
        if (!playerClass) {
            return false;
        }
        return playerClass.getFitToScreenStatus(udid, displayInfo);
    }

    public static start(
        query: URLSearchParams | ParamsStreamScrcpy,
        streamReceiver?: StreamReceiverScrcpy,
        player?: BasePlayer,
        fitToScreen?: boolean,
        videoSettings?: VideoSettings,
    ): StreamClientScrcpy {
        if (query instanceof URLSearchParams) {
            const params = StreamClientScrcpy.parseParameters(query);
            return new StreamClientScrcpy(params, streamReceiver, player, fitToScreen, videoSettings);
        } else {
            return new StreamClientScrcpy(query, streamReceiver, player, fitToScreen, videoSettings);
        }
    }

    private static createVideoSettingsWithBounds(old: VideoSettings, newBounds: Size): VideoSettings {
        return new VideoSettings({
            crop: old.crop,
            bitrate: old.bitrate,
            bounds: newBounds,
            maxFps: old.maxFps,
            iFrameInterval: old.iFrameInterval,
            sendFrameMeta: old.sendFrameMeta,
            lockedVideoOrientation: old.lockedVideoOrientation,
            displayId: old.displayId,
            codecOptions: old.codecOptions,
            encoderName: old.encoderName,
        });
    }

    protected constructor(
        params: ParamsStreamScrcpy,
        streamReceiver?: StreamReceiverScrcpy,
        player?: BasePlayer,
        fitToScreen?: boolean,
        videoSettings?: VideoSettings,
    ) {
        super(params);
        this.ensureFonts();
        if (streamReceiver) {
            this.streamReceiver = streamReceiver;
        } else {
            this.streamReceiver = new StreamReceiverScrcpy(this.params);
        }

        const { udid, player: playerName } = this.params;
        this.startStream({ udid, player, playerName, fitToScreen, videoSettings });
        this.setBodyClass('stream lab-mode');
    }

    private ensureFonts(): void {
        if (!document.querySelector('link[data-sally-lab-fonts="true"]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500&family=Grandstander:wght@700;900&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap';
            link.dataset.sallyLabFonts = 'true';
            document.head.appendChild(link);
        }
    }

    private getLabApiBase(): string {
        const pathname = window.location.pathname.replace(/\/$/, '');
        return `${pathname}/api/lab/device/${encodeURIComponent(this.params.udid)}`;
    }

    private getNow(): string {
        return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    private setLabStatus(message: string, tone: 'neutral' | 'success' | 'error' = 'neutral'): void {
        if (!this.labStatusNode) {
            return;
        }
        this.labStatusNode.textContent = message;
        this.labStatusNode.className = `lab-operator-status tone-${tone}`;
    }

    private scrollThreadToBottom(): void {
        if (!this.chatThreadNode) {
            return;
        }
        this.chatThreadNode.scrollTop = this.chatThreadNode.scrollHeight;
    }

    private addMessage(role: 'operator' | 'sally', text: string): HTMLElement | undefined {
        if (!this.chatThreadNode) {
            return;
        }
        const holder = document.createElement('div');
        holder.className = 'msg';
        const sender = role === 'operator' ? 'Operator' : 'Sally Lab';
        const avatar = role === 'operator' ? 'P' : 'S';
        holder.innerHTML = `
            <div class="msg-meta">
                <div class="msg-avatar ${role}">${avatar}</div>
                <span class="msg-sender">${sender}</span>
                <span class="msg-time">${this.getNow()}</span>
            </div>
            <div class="msg-body ${role}-msg"></div>
        `;
        const body = holder.querySelector('.msg-body');
        if (body) {
            body.textContent = text;
        }
        this.chatThreadNode.appendChild(holder);
        this.scrollThreadToBottom();
        return holder;
    }

    private autoResizePrompt(textarea: HTMLTextAreaElement): void {
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.min(textarea.scrollHeight, 240)}px`;
    }

    private async streamAssistantReply(message: string): Promise<void> {
        const screenshot = await this.requestLab<{ imageDataUrl: string }>('/screenshot');
        const holder = this.addMessage('sally', 'Analyzing current screen...');
        const body = holder?.querySelector<HTMLElement>('.msg-body');
        this.setLabStatus('Capturing screen and starting GPT-5.4...', 'neutral');
        const response = await fetch(`${this.getLabApiBase()}/ai/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message,
                model: this.modelSelectNode?.value || 'gpt-5.4',
                screenshotUrl: screenshot.imageDataUrl,
            }),
        });
        if (!response.ok || !response.body) {
            const errorText = await response.text();
            throw new Error(errorText || 'AI chat request failed');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let text = '';

        while (true) {
            const { value, done } = await reader.read();
            if (done) {
                break;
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
                        if (!payloadText) {
                            return;
                        }
                        const payload = JSON.parse(payloadText) as { delta?: string; done?: boolean; error?: string };
                        if (payload.error) {
                            throw new Error(payload.error);
                        }
                        if (payload.delta) {
                            text += payload.delta;
                            if (body) {
                                body.textContent = text;
                            }
                            this.scrollThreadToBottom();
                        }
                    });
                frameEnd = buffer.indexOf('\n\n');
            }
        }

        if (body && !text.trim()) {
            body.textContent = 'No response text returned.';
        }
        this.setLabStatus('GPT-5.4 response complete.', 'success');
    }

    private async requestLab<T>(path: string, init?: RequestInit): Promise<T> {
        const response = await fetch(`${this.getLabApiBase()}${path}`, init);
        const payload = await response.json();
        if (!response.ok || !payload.ok) {
            throw new Error(payload.error || 'Lab request failed');
        }
        return payload as T;
    }

    private updateDeviceInfo(status: {
        deviceName: string;
        state: string;
        appRunning: boolean;
        pids?: number[];
        manufacturer?: string;
    }): void {
        if (this.deviceNameNode) {
            this.deviceNameNode.textContent = status.deviceName || 'Samsung S10+';
        }
        if (this.deviceSerialNode) {
            this.deviceSerialNode.textContent = this.params.udid;
        }
        if (this.infoValueNodes.MODEL) {
            this.infoValueNodes.MODEL.textContent = status.deviceName || 'SM-G975F';
        }
        if (this.infoValueNodes.SALLY) {
            this.infoValueNodes.SALLY.textContent = status.appRunning ? 'running' : 'idle';
            this.infoValueNodes.SALLY.className = `info-cell-value ${status.appRunning ? 'green' : 'red'}`;
        }
        if (this.infoValueNodes.ADB) {
            this.infoValueNodes.ADB.textContent = status.state === 'device' ? 'connected' : status.state;
            this.infoValueNodes.ADB.className = `info-cell-value ${status.state === 'device' ? 'green' : 'red'}`;
        }
        if (this.infoValueNodes.STREAM) {
            this.infoValueNodes.STREAM.textContent = 'ws-scrcpy';
            this.infoValueNodes.STREAM.className = 'info-cell-value green';
        }
    }

    private async refreshLabStatus(): Promise<void> {
        const payload = await this.requestLab<{
            status: { deviceName: string; state: string; appRunning: boolean; pids?: number[]; manufacturer?: string };
        }>('/status');
        this.setLabStatus('');
        this.updateDeviceInfo(payload.status);
    }

    private async handlePrompt(): Promise<void> {
        const rawPrompt = this.labPromptNode?.value.trim() || '';
        if (!rawPrompt) {
            this.setLabStatus('Enter a prompt first.', 'error');
            return;
        }
        this.labPromptNode && (this.labPromptNode.value = '');
        this.labPromptNode && this.autoResizePrompt(this.labPromptNode);
        this.addMessage('operator', rawPrompt);
        await this.streamAssistantReply(rawPrompt);
    }

    private sendPhoneTouch(action: number, x: number, y: number, pressure = 1, pointerId = 0): void {
        const screenSize = new Size(1440, 3040);
        const position = new Position(new Point(Math.max(0, Math.min(1439, x)), Math.max(0, Math.min(3039, y))), screenSize);
        this.sendMessage(new TouchControlMessage(action, pointerId, position, pressure, MotionEvent.BUTTON_PRIMARY));
    }

    private bindPhoneScreenControls(screen: HTMLElement): void {
        const DEVICE_WIDTH = 1440;
        const DEVICE_HEIGHT = 3040;
        const getScaledCoords = (event: MouseEvent | TouchEvent): { x: number; y: number } => {
            const rect = screen.getBoundingClientRect();
            const point = 'touches' in event ? (event.touches[0] || event.changedTouches[0]) : event;
            const scaleX = DEVICE_WIDTH / rect.width;
            const scaleY = DEVICE_HEIGHT / rect.height;
            return {
                x: Math.round((point.clientX - rect.left) * scaleX),
                y: Math.round((point.clientY - rect.top) * scaleY),
            };
        };
        let mouseDown = false;
        screen.style.cursor = 'pointer';
        screen.style.userSelect = 'none';
        console.log('scrcpy control surface:', Object.keys(window).filter((k) => k.toLowerCase().includes('scrcpy') || k.toLowerCase().includes('device') || k.toLowerCase().includes('control')));
        screen.addEventListener('mousedown', (event: MouseEvent) => {
            event.preventDefault();
            mouseDown = true;
            const { x, y } = getScaledCoords(event);
            console.log('[SallyLab][screen-down]', { x, y });
            this.sendPhoneTouch(MotionEvent.ACTION_DOWN, x, y);
        });
        screen.addEventListener('mousemove', (event: MouseEvent) => {
            if (!mouseDown || event.buttons === 0) {
                return;
            }
            event.preventDefault();
            const { x, y } = getScaledCoords(event);
            console.log('[SallyLab][screen-move]', { x, y });
            this.sendPhoneTouch(MotionEvent.ACTION_MOVE, x, y);
        });
        const mouseUp = (event: MouseEvent) => {
            if (!mouseDown) {
                return;
            }
            event.preventDefault();
            mouseDown = false;
            const { x, y } = getScaledCoords(event);
            console.log('[SallyLab][screen-up]', { x, y });
            this.sendPhoneTouch(MotionEvent.ACTION_UP, x, y);
        };
        screen.addEventListener('mouseup', mouseUp);
        screen.addEventListener('mouseleave', (event: MouseEvent) => {
            if (!mouseDown) {
                return;
            }
            mouseUp(event);
        });
        screen.addEventListener('touchstart', (event: TouchEvent) => {
            event.preventDefault();
            const { x, y } = getScaledCoords(event);
            console.log('[SallyLab][screen-touchstart]', { x, y });
            this.sendPhoneTouch(MotionEvent.ACTION_DOWN, x, y, event.touches[0]?.force || 1);
        }, { passive: false });
        screen.addEventListener('touchmove', (event: TouchEvent) => {
            event.preventDefault();
            const { x, y } = getScaledCoords(event);
            console.log('[SallyLab][screen-touchmove]', { x, y });
            this.sendPhoneTouch(MotionEvent.ACTION_MOVE, x, y, event.touches[0]?.force || 1);
        }, { passive: false });
        screen.addEventListener('touchend', (event: TouchEvent) => {
            event.preventDefault();
            const { x, y } = getScaledCoords(event);
            console.log('[SallyLab][screen-touchend]', { x, y });
            this.sendPhoneTouch(MotionEvent.ACTION_UP, x, y, 0);
        }, { passive: false });
    }

    private bindLabShell(shell: HTMLElement): void {
        const q = <T extends HTMLElement>(selector: string): T => {
            const element = shell.querySelector(selector);
            if (!element) {
                throw new Error(`Missing lab element: ${selector}`);
            }
            return element as T;
        };
        this.labStatusNode = q<HTMLElement>('#lab-operator-status');
        this.chatThreadNode = q<HTMLElement>('#lab-chat-thread');
        this.labPromptNode = q<HTMLTextAreaElement>('#lab-prompt');
        this.deviceNameNode = q<HTMLElement>('#lab-device-name');
        this.deviceSerialNode = q<HTMLElement>('#lab-device-serial');
        this.modelSelectNode = q<HTMLSelectElement>('#lab-model-select');
        this.themeToggleNode = q<HTMLButtonElement>('#lab-theme-toggle');
        const sidebarToggleInput = q<HTMLInputElement>('#lab-sidebar-toggle');
        const shellLayout = q<HTMLElement>('#lab-shell');
        const sidebarToggleLabel = shell.querySelector<HTMLElement>('.sidebar-brand-toggle');
        const sidebarToggleIcon = sidebarToggleLabel?.querySelector<SVGElement>('svg path');
        shell.querySelectorAll<HTMLElement>('[data-info-key]').forEach((node) => {
            const key = node.dataset.infoKey;
            if (key) {
                this.infoValueNodes[key] = node;
            }
        });

        shell.querySelectorAll<HTMLElement>('[data-lab-task]').forEach((button) => {
            button.onclick = async () => {
                try {
                    const task = button.dataset.labTask;
                    if (task === 'prompt') {
                        await this.handlePrompt();
                    }
                } catch (error) {
                    const message = (error as Error).message;
                    this.addMessage('sally', message);
                    this.setLabStatus(message, 'error');
                }
            };
        });

        this.labPromptNode.oninput = () => this.autoResizePrompt(this.labPromptNode as HTMLTextAreaElement);
        this.labPromptNode.onkeydown = async (event: KeyboardEvent) => {
            if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                await this.handlePrompt();
            }
        };

        this.modelSelectNode.onchange = () => {
            this.addMessage('sally', `Model switched to ${this.modelSelectNode?.value}. Ready.`);
        };

        const syncSidebarState = (): void => {
            const expanded = sidebarToggleInput.checked;
            shellLayout.classList.toggle('sidebar-expanded', expanded);
            shellLayout.classList.toggle('expanded', expanded);
            if (sidebarToggleIcon) {
                sidebarToggleIcon.setAttribute('d', expanded ? 'm15 18-6-6 6-6' : 'm9 6 6 6-6 6');
            }
            try {
                window.localStorage.setItem('sally-sidebar', expanded ? 'expanded' : 'collapsed');
            } catch (error) {
                console.warn('Unable to persist sidebar state', error);
            }
        };
        try {
            const savedSidebar = window.localStorage.getItem('sally-sidebar');
            if (savedSidebar === 'collapsed') {
                sidebarToggleInput.checked = false;
            } else if (savedSidebar === 'expanded') {
                sidebarToggleInput.checked = true;
            }
        } catch (error) {
            console.warn('Unable to read sidebar state', error);
        }
        sidebarToggleInput.onchange = () => syncSidebarState();
        syncSidebarState();

        this.themeToggleNode.onclick = () => {
            const root = document.documentElement;
            const nextTheme = root.dataset.theme === 'light' ? 'dark' : 'light';
            root.dataset.theme = nextTheme;
            document.body.dataset.theme = nextTheme;
            document.querySelectorAll<HTMLImageElement>('.phone-frame-overlay').forEach((img) => {
                const nextSrc = nextTheme === 'light' ? img.dataset.lightSrc : img.dataset.darkSrc;
                if (nextSrc) {
                    img.src = nextSrc;
                }
            });
            try {
                window.localStorage.setItem('sally-theme', nextTheme);
            } catch (error) {
                console.warn('Unable to persist theme', error);
            }
        };

        this.refreshLabStatus().catch((error) => {
            this.setLabStatus((error as Error).message, 'error');
        });
    }

    public static parseParameters(params: URLSearchParams): ParamsStreamScrcpy {
        const typedParams = super.parseParameters(params);
        const { action } = typedParams;
        if (action !== ACTION.STREAM_SCRCPY) {
            throw Error('Incorrect action');
        }
        return {
            ...typedParams,
            action,
            player: Util.parseString(params, 'player', true),
            udid: Util.parseString(params, 'udid', true),
            ws: Util.parseString(params, 'ws', true),
        };
    }

    public OnDeviceMessage = (message: DeviceMessage): void => {
        if (this.moreBox) {
            this.moreBox.OnDeviceMessage(message);
        }
    };

    public onVideo = (data: ArrayBuffer): void => {
        if (!this.player) {
            return;
        }
        const STATE = BasePlayer.STATE;
        if (this.player.getState() === STATE.PAUSED) {
            this.player.play();
        }
        if (this.player.getState() === STATE.PLAYING) {
            this.player.pushFrame(new Uint8Array(data));
        }
    };

    public onClientsStats = (stats: ClientsStats): void => {
        this.deviceName = stats.deviceName;
        this.clientId = stats.clientId;
        this.setTitle(`Stream ${this.deviceName}`);
    };

    public onDisplayInfo = (infoArray: DisplayCombinedInfo[]): void => {
        if (!this.player) {
            return;
        }
        let currentSettings = this.player.getVideoSettings();
        const displayId = currentSettings.displayId;
        const info = infoArray.find((value) => {
            return value.displayInfo.displayId === displayId;
        });
        if (!info) {
            return;
        }
        if (this.player.getState() === BasePlayer.STATE.PAUSED) {
            this.player.play();
        }
        const { videoSettings, screenInfo } = info;
        this.player.setDisplayInfo(info.displayInfo);
        if (typeof this.fitToScreen !== 'boolean') {
            this.fitToScreen = this.player.getFitToScreenStatus();
        }
        if (this.fitToScreen) {
            const newBounds = this.getMaxSize();
            if (newBounds) {
                currentSettings = StreamClientScrcpy.createVideoSettingsWithBounds(currentSettings, newBounds);
                this.player.setVideoSettings(currentSettings, this.fitToScreen, false);
            }
        }
        if (!videoSettings || !screenInfo) {
            this.joinedStream = true;
            this.sendMessage(CommandControlMessage.createSetVideoSettingsCommand(currentSettings));
            return;
        }

        this.clientsCount = info.connectionCount;
        let min = VideoSettings.copy(videoSettings);
        const oldInfo = this.player.getScreenInfo();
        if (!screenInfo.equals(oldInfo)) {
            this.player.setScreenInfo(screenInfo);
        }

        if (!videoSettings.equals(currentSettings)) {
            this.applyNewVideoSettings(videoSettings, videoSettings.equals(this.requestedVideoSettings));
        }
        if (!oldInfo) {
            const bounds = currentSettings.bounds;
            const videoSize: Size = screenInfo.videoSize;
            const onlyOneClient = this.clientsCount === 0;
            const smallerThenCurrent = bounds && (bounds.width < videoSize.width || bounds.height < videoSize.height);
            if (onlyOneClient || smallerThenCurrent) {
                min = currentSettings;
            }
            const minBounds = currentSettings.bounds?.intersect(min.bounds);
            if (minBounds && !minBounds.equals(min.bounds)) {
                min = StreamClientScrcpy.createVideoSettingsWithBounds(min, minBounds);
            }
        }
        if (!min.equals(videoSettings) || !this.joinedStream) {
            this.joinedStream = true;
            this.sendMessage(CommandControlMessage.createSetVideoSettingsCommand(min));
        }
    };

    public onDisconnected = (): void => {
        this.streamReceiver.off('deviceMessage', this.OnDeviceMessage);
        this.streamReceiver.off('video', this.onVideo);
        this.streamReceiver.off('clientsStats', this.onClientsStats);
        this.streamReceiver.off('displayInfo', this.onDisplayInfo);
        this.streamReceiver.off('disconnected', this.onDisconnected);

        this.filePushHandler?.release();
        this.filePushHandler = undefined;
        this.touchHandler?.release();
        this.touchHandler = undefined;
    };

    public startStream({ udid, player, playerName, videoSettings, fitToScreen }: StartParams): void {
        if (!udid) {
            throw Error(`Invalid udid value: "${udid}"`);
        }

        this.fitToScreen = fitToScreen;
        if (!player) {
            if (typeof playerName !== 'string') {
                throw Error('Must provide BasePlayer instance or playerName');
            }
            let displayInfo: DisplayInfo | undefined;
            if (this.streamReceiver && videoSettings) {
                displayInfo = this.streamReceiver.getDisplayInfo(videoSettings.displayId);
            }
            const p = StreamClientScrcpy.createPlayer(playerName, udid, displayInfo);
            if (!p) {
                throw Error(`Unsupported player: "${playerName}"`);
            }
            if (typeof fitToScreen !== 'boolean') {
                fitToScreen = StreamClientScrcpy.getFitToScreen(playerName, udid, displayInfo);
            }
            player = p;
        }
        this.player = player;
        this.setTouchListeners(player);

        if (!videoSettings) {
            videoSettings = player.getVideoSettings();
        }

        const deviceView = document.createElement('div');
        deviceView.className = 'device-view';
        const stop = (ev?: string | Event) => {
            if (ev && ev instanceof Event && ev.type === 'error') {
                console.error(TAG, ev);
            }
            let parent;
            parent = deviceView.parentElement;
            if (parent) {
                parent.removeChild(deviceView);
            }
            parent = moreBox.parentElement;
            if (parent) {
                parent.removeChild(moreBox);
            }
            this.streamReceiver.stop();
            if (this.player) {
                this.player.stop();
            }
        };

        const googMoreBox = (this.moreBox = new GoogMoreBox(udid, player, this));
        const moreBox = googMoreBox.getHolderElement();
        googMoreBox.setOnStop(stop);
        const googToolBox = GoogToolBox.createToolBox(udid, player, this, moreBox);
        this.controlButtons = googToolBox.getHolderElement();
        const video = document.createElement('div');
        video.className = 'video';
        deviceView.appendChild(video);
        deviceView.appendChild(moreBox);
        player.setParent(video);
        player.pause();

        const { deviceStage } = this.ensureLabShell();
        const framedDevice = this.wrapDeviceView(deviceView);
        deviceStage.appendChild(this.controlButtons);
        deviceStage.appendChild(framedDevice);
        if (fitToScreen) {
            const newBounds = this.getMaxSize();
            if (newBounds) {
                videoSettings = StreamClientScrcpy.createVideoSettingsWithBounds(videoSettings, newBounds);
            }
        }
        this.applyNewVideoSettings(videoSettings, false);
        const element = player.getTouchableElement();
        const logger = new DragAndPushLogger(element);
        this.filePushHandler = new FilePushHandler(element, new ScrcpyFilePushStream(this.streamReceiver));
        this.filePushHandler.addEventListener(logger);

        const streamReceiver = this.streamReceiver;
        streamReceiver.on('deviceMessage', this.OnDeviceMessage);
        streamReceiver.on('video', this.onVideo);
        streamReceiver.on('clientsStats', this.onClientsStats);
        streamReceiver.on('displayInfo', this.onDisplayInfo);
        streamReceiver.on('disconnected', this.onDisconnected);
        console.log(TAG, player.getName(), udid);
    }

    public sendMessage(message: ControlMessage): void {
        this.streamReceiver.sendEvent(message);
    }

    public getDeviceName(): string {
        return this.deviceName;
    }

    private ensureLabShell(): { deviceStage: HTMLElement } {
        let shell = document.getElementById('lab-shell');
        if (!shell) {
            const shellTemplate = html`<div id="app" class="lab-shell-root">
                <input id="lab-sidebar-toggle" class="sidebar-toggle-input" type="checkbox" checked />
                <header id="app-header" class="topbar app-header">
                    <div class="topbar-logo header-brand header-left">
                        <div class="sal-icon">S</div>
                        <span class="topbar-title">Sally Lab</span>
                    </div>
                    <div class="header-right header-actions">
                        <div class="topbar-actions">
                            <button class="btn-icon" type="button" title="Refresh" aria-label="Refresh">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"/><path d="M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                            </button>
                            <button id="lab-theme-toggle" class="btn-icon" type="button" title="Toggle theme" aria-label="Toggle theme">
                                <svg class="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 1 0 9 9 9 9 0 1 1-9-9Z"/></svg>
                                <svg class="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>
                            </button>
                        </div>
                    </div>
                </header>
                <div id="lab-shell" class="app-shell app-body sidebar-expanded lab-shell">
                    <nav id="sidebar" class="lab-sidebar sidebar">
                        <div class="sidebar-brand-block sidebar-toggle-block">
                            <label for="lab-sidebar-toggle" class="sidebar-brand-toggle" aria-label="Toggle sidebar">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
                            </label>
                        </div>
                        <nav class="sidebar-nav">
                            <button class="sidebar-nav-item" type="button" aria-label="Home">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>
                                <span class="sidebar-nav-label">Home</span>
                            </button>
                            <button class="sidebar-nav-item active" type="button" aria-label="Console">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17 10 11 4 5"/><path d="M12 19h8"/></svg>
                                <span class="sidebar-nav-label">Console</span>
                            </button>
                            <button class="sidebar-nav-item" type="button" aria-label="Testing">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v7.31"/><path d="M14 9.3V2"/><path d="M8.5 2h7"/><path d="M14 9.3a6.5 6.5 0 1 1-4 0"/></svg>
                                <span class="sidebar-nav-label">Testing</span>
                            </button>
                        </nav>
                        <div class="sidebar-spacer"></div>
                        <div class="sidebar-bottom">
                            <a class="sidebar-bottom-link" href="https://github.com" target="_blank" rel="noreferrer" aria-label="GitHub">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 22v-4a4.8 4.8 0 0 0-1-3c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 19 4.77 5.07 5.07 0 0 0 18.91 1S17.73.65 15 2.48a13.38 13.38 0 0 0-6 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77 5.44 5.44 0 0 0 3.56 8c0 5.42 3.3 6.61 6.44 7a4.8 4.8 0 0 0-1 3v4"/><path d="M9 18c-4.51 2-5-2-7-2"/></svg>
                            </a>
                            <button class="sidebar-bottom-link" type="button" aria-label="Settings">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82L4.21 7.2a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33h.01A1.65 1.65 0 0 0 10 3.25V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01A1.65 1.65 0 0 0 20.75 10H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>
                            </button>
                        </div>
                    </nav>
                    <main id="chat-panel" class="chat-panel center-panel">
                        <div id="message-list" class="message-list workspace-log-wrap">
                            <div class="empty-hint empty-state workspace-empty-state" aria-hidden="true">
                            </div>
                            <div id="lab-chat-thread" class="workspace-log"></div>
                        </div>
                        <div id="composer-wrap" class="composer-wrapper prompt-bar">
                            <div id="lab-operator-status" class="lab-operator-status"></div>
                            <div id="composer" class="composer-card prompt-inner">
                                <textarea id="lab-prompt" class="composer-input prompt-input composer-textarea" rows="1" placeholder=""></textarea>
                                <div id="composer-controls" class="composer-controls-row composer-controls">
                                    <div id="composer-left" class="composer-left-controls composer-left">
                                        <div class="model-btn model-selector model-selector-wrap prompt-model-wrap">
                                            <svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.176A4 4 0 0 0 6 13h12a4 4 0 0 0-.003-7.824A3 3 0 1 0 12 5"/><path d="M8 13v3"/><path d="M12 13v5"/><path d="M16 13v3"/></svg>
                                            <select id="lab-model-select" class="prompt-model-selector model-name">
                                                <option value="gpt-5.4" selected>GPT-5.4</option>
                                                <option value="claude-sonnet-4-6">claude-sonnet-4-6</option>
                                                <option value="gpt-4.5">GPT-4.5</option>
                                                <option value="gpt-4o">GPT-4o</option>
                                            </select>
                                            <svg class="model-selector-chevron prompt-model-chevron chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
                                        </div>
                                        <div class="composer-divider"></div>
                                        <button class="composer-icon-btn prompt-icon-button prompt-clip" type="button" aria-label="Attach file">
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.48l9.2-9.2a4 4 0 0 1 5.65 5.66l-9.2 9.19a2 2 0 1 1-2.82-2.82l8.48-8.48"/></svg>
                                        </button>
                                        <button class="composer-icon-btn prompt-icon-button prompt-mic" type="button" aria-label="Voice input">
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/><path d="M8 21h8"/></svg>
                                        </button>
                                    </div>
                                    <button class="send-btn prompt-send" type="button" data-lab-task="prompt" aria-label="Send prompt">
                                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </main>
                    <aside id="device-panel" class="device-panel right-panel">
                        <div class="device-meta-hidden" aria-hidden="true">
                            <span id="lab-device-name">Samsung S10+</span>
                            <span id="lab-device-serial">${this.params.udid}</span>
                        </div>
                        <div class="device-mirror-panel">
                            <div id="lab-device-stage" class="device-body lab-device-stage"></div>
                        </div>
                        <div class="device-panel-meta">
                            <div class="status-row device-panel-badge device-status"><span class="dot"></span><span>ADB Connected</span></div>
                        </div>
                        <div class="metadata-grid device-info-strip device-meta">
                            <div class="info-cell meta-item"><span class="info-cell-label meta-label">MODEL</span><span class="info-cell-value meta-value" data-info-key="MODEL">SM-G975F</span></div>
                            <div class="info-cell meta-item"><span class="info-cell-label meta-label">SALLY</span><span class="info-cell-value meta-value active" data-info-key="SALLY">running</span></div>
                            <div class="info-cell meta-item"><span class="info-cell-label meta-label">BATTERY</span><span class="info-cell-value meta-value" data-info-key="BATTERY">87%</span></div>
                            <div class="info-cell meta-item"><span class="info-cell-label meta-label">ADB</span><span class="info-cell-value meta-value active" data-info-key="ADB">connected</span></div>
                            <div class="info-cell meta-item"><span class="info-cell-label meta-label">STREAM</span><span class="info-cell-value meta-value active" data-info-key="STREAM">ws-scrcpy</span></div>
                            <div class="info-cell meta-item"><span class="info-cell-label meta-label">ANDROID</span><span class="info-cell-value meta-value" data-info-key="ANDROID">12</span></div>
                        </div>
                    </aside>
                </div>
            </div>`;
            shell = shellTemplate.content.firstElementChild as HTMLElement | null;
            if (!shell) {
                throw new Error('Failed to create lab shell');
            }
            document.body.appendChild(shell);
            this.bindLabShell(shell);
        }
        let stage = document.getElementById('lab-device-stage');
        if (!stage) {
            throw new Error('Missing lab device stage');
        }
        return { deviceStage: stage };
    }

    private wrapDeviceView(deviceView: HTMLElement): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = 'phone-frame-wrap device-frame-wrap';

        const frame = document.createElement('div');
        frame.id = 'phone-frame';
        frame.className = 'phone-frame s10-frame';

        const screenArea = document.createElement('div');
        screenArea.id = 'phone-screen';
        screenArea.className = 'phone-screen phone-screen-area s10-screen device-mirror-screen';

        const frameOverlay = document.createElement('img');
        frameOverlay.className = 'phone-frame-overlay';
        frameOverlay.alt = '';
        frameOverlay.draggable = false;
        frameOverlay.setAttribute('aria-hidden', 'true');
        frameOverlay.dataset.lightSrc = S10PrismWhiteFramePNG;
        frameOverlay.dataset.darkSrc = S10PrismBlackFramePNG;
        const rootTheme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
        frameOverlay.src = rootTheme === 'light' ? S10PrismWhiteFramePNG : S10PrismBlackFramePNG;

        screenArea.appendChild(deviceView);
        frame.appendChild(screenArea);
        frame.appendChild(frameOverlay);
        wrap.appendChild(frame);

        this.bindPhoneScreenControls(screenArea);
        requestAnimationFrame(() => {
            const panel = document.querySelector('.device-panel') as HTMLElement | null;
            const stage = document.getElementById('lab-device-stage') as HTMLElement | null;
            const frameRect = frame.getBoundingClientRect();
            const screenRect = screenArea.getBoundingClientRect();
            console.log('[SallyLab][device-frame]', {
                frame: { width: Math.round(frameRect.width), height: Math.round(frameRect.height) },
                screen: { width: Math.round(screenRect.width), height: Math.round(screenRect.height) },
                panelWidth: panel ? Math.round(panel.getBoundingClientRect().width) : null,
                stageWidth: stage ? Math.round(stage.getBoundingClientRect().width) : null,
                screenParentMatches: deviceView.parentElement === screenArea,
                stageOverflow: stage ? getComputedStyle(stage).overflow : null,
                panelOverflowY: panel ? getComputedStyle(panel).overflowY : null,
            });
        });
        return wrap;
    }

    public setHandleKeyboardEvents(enabled: boolean): void {
        if (enabled) {
            KeyInputHandler.addEventListener(this);
        } else {
            KeyInputHandler.removeEventListener(this);
        }
    }

    public onKeyEvent(event: KeyCodeControlMessage): void {
        this.sendMessage(event);
    }

    public sendNewVideoSetting(videoSettings: VideoSettings): void {
        this.requestedVideoSettings = videoSettings;
        this.sendMessage(CommandControlMessage.createSetVideoSettingsCommand(videoSettings));
    }

    public getClientId(): number {
        return this.clientId;
    }

    public getClientsCount(): number {
        return this.clientsCount;
    }

    public getMaxSize(): Size | undefined {
        if (!this.controlButtons) {
            return;
        }
        const body = document.body;
        const width = (body.clientWidth - this.controlButtons.clientWidth) & ~15;
        const height = body.clientHeight & ~15;
        return new Size(width, height);
    }

    private setTouchListeners(player: BasePlayer): void {
        if (this.touchHandler) {
            return;
        }
        this.touchHandler = new FeaturedInteractionHandler(player, this);
    }

    private applyNewVideoSettings(videoSettings: VideoSettings, saveToStorage: boolean): void {
        let fitToScreen = false;

        // TODO: create control (switch/checkbox) instead
        if (videoSettings.bounds && videoSettings.bounds.equals(this.getMaxSize())) {
            fitToScreen = true;
        }
        if (this.player) {
            this.player.setVideoSettings(videoSettings, fitToScreen, saveToStorage);
        }
    }

    public static createEntryForDeviceList(
        descriptor: GoogDeviceDescriptor,
        blockClass: string,
        fullName: string,
        params: ParamsDeviceTracker,
    ): HTMLElement | DocumentFragment | undefined {
        const hasPid = descriptor.pid !== -1;
        if (hasPid) {
            const configureButtonId = `configure_${Util.escapeUdid(descriptor.udid)}`;
            const e = html`<div class="stream ${blockClass}">
                <button
                    ${Attribute.UDID}="${descriptor.udid}"
                    ${Attribute.COMMAND}="${ControlCenterCommand.CONFIGURE_STREAM}"
                    ${Attribute.FULL_NAME}="${fullName}"
                    ${Attribute.SECURE}="${params.secure}"
                    ${Attribute.HOSTNAME}="${params.hostname}"
                    ${Attribute.PORT}="${params.port}"
                    ${Attribute.PATHNAME}="${params.pathname}"
                    ${Attribute.USE_PROXY}="${params.useProxy}"
                    id="${configureButtonId}"
                    class="active action-button"
                >
                    Configure stream
                </button>
            </div>`;
            const a = e.content.getElementById(configureButtonId);
            a && (a.onclick = this.onConfigureStreamClick);
            return e.content;
        }
        return;
    }

    private static onConfigureStreamClick = (event: MouseEvent): void => {
        const button = event.currentTarget as HTMLAnchorElement;
        const udid = Util.parseStringEnv(button.getAttribute(Attribute.UDID) || '');
        const fullName = button.getAttribute(Attribute.FULL_NAME);
        const secure = Util.parseBooleanEnv(button.getAttribute(Attribute.SECURE) || undefined) || false;
        const hostname = Util.parseStringEnv(button.getAttribute(Attribute.HOSTNAME) || undefined) || '';
        const port = Util.parseIntEnv(button.getAttribute(Attribute.PORT) || undefined);
        const pathname = Util.parseStringEnv(button.getAttribute(Attribute.PATHNAME) || undefined) || '';
        const useProxy = Util.parseBooleanEnv(button.getAttribute(Attribute.USE_PROXY) || undefined);
        if (!udid) {
            throw Error(`Invalid udid value: "${udid}"`);
        }
        if (typeof port !== 'number') {
            throw Error(`Invalid port type: ${typeof port}`);
        }
        const tracker = DeviceTracker.getInstance({
            type: 'android',
            secure,
            hostname,
            port,
            pathname,
            useProxy,
        });
        const descriptor = tracker.getDescriptorByUdid(udid);
        if (!descriptor) {
            return;
        }
        event.preventDefault();
        const elements = document.getElementsByName(`${DeviceTracker.AttributePrefixInterfaceSelectFor}${fullName}`);
        if (!elements || !elements.length) {
            return;
        }
        const select = elements[0] as HTMLSelectElement;
        const optionElement = select.options[select.selectedIndex];
        const ws = optionElement.getAttribute(Attribute.URL);
        const name = optionElement.getAttribute(Attribute.NAME);
        if (!ws || !name) {
            return;
        }
        const options: ParamsStreamScrcpy = {
            udid,
            ws,
            player: '',
            action: ACTION.STREAM_SCRCPY,
            secure,
            hostname,
            port,
            pathname,
            useProxy,
        };
        const dialog = new ConfigureScrcpy(tracker, descriptor, options);
        dialog.on('closed', StreamClientScrcpy.onConfigureDialogClosed);
    };

    private static onConfigureDialogClosed = (event: { dialog: ConfigureScrcpy; result: boolean }): void => {
        event.dialog.off('closed', StreamClientScrcpy.onConfigureDialogClosed);
        if (event.result) {
            HostTracker.getInstance().destroy();
        }
    };
}
