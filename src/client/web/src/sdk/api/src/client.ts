import {
	type EndpointConfig,
	type EndpointOverrides,
	resolveEndpoints,
} from "./endpoints.ts";

const DEFAULT_SOCKET_TIMEOUT_MS = 10_000;

export interface ClientOptions {
	readonly endpoints?: EndpointOverrides;
	readonly getToken?: () => string | null | undefined;
	readonly fetchImpl?: typeof fetch;
	/** How long `connectSocket()` waits for the server to accept the token. Default: 10 000 ms. */
	readonly socketTimeoutMs?: number;
}

export interface HealthProbe {
	readonly alive: boolean;
}

export interface ReadyProbe {
	readonly ready: boolean;
}

export interface OperationsList {
	readonly operations: readonly string[];
}

export interface AuthCredentials {
	readonly email: string;
	readonly password: string;
	readonly [key: string]: unknown;
}

export interface AuthTokenResult {
	readonly access: string;
	readonly actor: string;
}

export interface AuthSessionResult<TAccount = Record<string, unknown>> {
	readonly actor: string;
	readonly account: TAccount;
}

export interface SocketHandlers {
	readonly onMessage?: (payload: unknown) => void;
	readonly onClose?: (event: CloseEvent) => void;
	readonly onError?: (event: Event) => void;
}

export interface SocketSession {
	readonly socket: WebSocket;
	sendRpc(method: string, params?: unknown, id?: string | number): void;
	close(code?: number, reason?: string): void;
}

export interface GwaClient {
	readonly endpoints: EndpointConfig;
	health(): Promise<HealthProbe>;
	ready(): Promise<ReadyProbe>;
	signup(credentials: AuthCredentials): Promise<AuthTokenResult>;
	signin(credentials: AuthCredentials): Promise<AuthTokenResult>;
	session<TAccount = Record<string, unknown>>(): Promise<
		AuthSessionResult<TAccount>
	>;
	operations(): Promise<OperationsList>;
	invoke<TResult = unknown>(
		service: string,
		operation: string,
		payload: unknown,
	): Promise<TResult>;
	rpc<TResult = unknown>(
		method: string,
		params?: unknown,
		id?: string | number,
	): Promise<TResult>;
	artifactUrl(id: string): string;
	downloadArtifact(id: string): Promise<Blob>;
	connectSocket(handlers?: SocketHandlers): Promise<SocketSession>;
}

export class ApiFault extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "ApiFault";
		this.status = status;
		this.code = code;
	}
}

function buildHeaders(
	getToken?: () => string | null | undefined,
	extra?: Record<string, string>,
): Record<string, string> {
	const headers: Record<string, string> = { ...extra };
	const token = getToken?.();
	if (token) headers.Authorization = `Bearer ${token}`;
	return headers;
}

async function readFault(response: Response): Promise<ApiFault> {
	const body: { readonly code?: unknown; readonly message?: unknown } =
		(await response.json().catch(() => null)) ?? {};
	return new ApiFault(
		response.status,
		typeof body.code === "string" ? body.code : "http_error",
		typeof body.message === "string" ? body.message : `HTTP ${response.status}`,
	);
}

async function parseJson<T>(response: Response): Promise<T> {
	if (!response.ok) throw await readFault(response);
	return (await response.json()) as T;
}

function wrapSocketSession(socket: WebSocket): SocketSession {
	return {
		socket,
		sendRpc(
			method: string,
			params: unknown = {},
			id: string | number = method,
		) {
			socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
		},
		close(code?: number, reason?: string) {
			socket.close(code, reason);
		},
	};
}

// Every way a WebSocket session can fail, in one table.
const SOCKET_FAULTS = {
	noToken: () =>
		new ApiFault(
			401,
			"unauthorized",
			"WebSocket session requires an auth token",
		),
	rejected: () =>
		new ApiFault(401, "unauthorized", "WebSocket authentication failed"),
	error: () => new ApiFault(502, "ws_error", "WebSocket connection failed"),
	closed: (event: CloseEvent) =>
		new ApiFault(
			401,
			"ws_closed",
			event.reason || `WebSocket closed (${event.code})`,
		),
	timeout: (ms: number) =>
		new ApiFault(
			504,
			"ws_timeout",
			`WebSocket authentication timed out after ${ms} ms`,
		),
};

function parseMessage(event: MessageEvent): unknown {
	try {
		return JSON.parse(String(event.data));
	} catch {
		return undefined;
	}
}

// Handshake: send the token on open, then wait for `{ authenticated: true }`.
// Until then, any other outcome fails the promise; afterwards events go to `handlers`.
function openAuthenticatedSocket(
	wsUrl: string,
	token: string,
	handlers: SocketHandlers,
	timeoutMs: number,
): Promise<SocketSession> {
	return new Promise<SocketSession>((resolve, reject) => {
		const socket = new WebSocket(wsUrl);
		let phase: "handshake" | "open" | "failed" = "handshake";

		// The handshake ends exactly once: accepted or failed.
		const settle = (next: "open" | "failed", done: () => void) => {
			if (phase !== "handshake") return;
			phase = next;
			clearTimeout(timer);
			done();
		};
		const fail = (fault: ApiFault) =>
			settle("failed", () => {
				reject(fault);
				socket.close();
			});
		const accept = () =>
			settle("open", () => resolve(wrapSocketSession(socket)));
		const timer = setTimeout(
			() => fail(SOCKET_FAULTS.timeout(timeoutMs)),
			timeoutMs,
		);

		// event → what it means during the handshake / once the session is open
		const on = {
			open: () => socket.send(JSON.stringify({ auth: token })),
			message: (event: MessageEvent) => {
				const data = parseMessage(event);
				if (data === undefined) return;
				if (phase === "open") return handlers.onMessage?.(data);
				const accepted =
					(data as { readonly authenticated?: boolean }).authenticated === true;
				if (accepted) accept();
				else fail(SOCKET_FAULTS.rejected());
			},
			error: (event: Event) =>
				phase === "open"
					? handlers.onError?.(event)
					: fail(SOCKET_FAULTS.error()),
			close: (event: CloseEvent) =>
				phase === "open"
					? handlers.onClose?.(event)
					: fail(SOCKET_FAULTS.closed(event)),
		};
		for (const [type, listener] of Object.entries(on)) {
			socket.addEventListener(type, listener as EventListener);
		}
	});
}

type RpcReply<T> = {
	readonly result?: T;
	readonly error?: { readonly code: number; readonly message: string };
};

export function createClient(options: ClientOptions = {}): GwaClient {
	const endpoints = resolveEndpoints(options.endpoints);
	const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
	const at = (path: string) => `${endpoints.apiBase}${path}`;
	const segment = encodeURIComponent;

	// The two request shapes every endpoint below is built from.
	const get = async <T>(path: string, auth = false) =>
		parseJson<T>(
			await fetchFn(at(path), {
				headers: auth ? buildHeaders(options.getToken) : {},
			}),
		);
	const post = async <T>(path: string, body: unknown, auth = true) =>
		parseJson<T>(
			await fetchFn(at(path), {
				method: "POST",
				headers: auth
					? buildHeaders(options.getToken, {
							"Content-Type": "application/json",
						})
					: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			}),
		);

	return {
		endpoints,
		health: () => get<HealthProbe>("/health"),
		ready: () => get<ReadyProbe>("/ready"),
		signup: (credentials) =>
			post<AuthTokenResult>("/auth/signup", credentials, false),
		signin: (credentials) =>
			post<AuthTokenResult>("/auth/signin", credentials, false),
		session: <TAccount = Record<string, unknown>>() =>
			get<AuthSessionResult<TAccount>>("/auth/session", true),
		operations: () => get<OperationsList>("/operations", true),
		invoke: <TResult = unknown>(
			service: string,
			operation: string,
			payload: unknown,
		) =>
			post<TResult>(
				`/operations/${segment(service)}/${segment(operation)}`,
				payload ?? {},
			),
		async rpc<TResult = unknown>(
			method: string,
			params: unknown = {},
			id: string | number = 1,
		) {
			const reply = await post<RpcReply<TResult>>("/rpc", {
				jsonrpc: "2.0",
				id,
				method,
				params,
			});
			if (reply.error) {
				throw new ApiFault(400, String(reply.error.code), reply.error.message);
			}
			return reply.result as TResult;
		},
		artifactUrl: (id: string) => at(`/artifacts/${segment(id)}`),
		async downloadArtifact(id: string) {
			const response = await fetchFn(at(`/artifacts/${segment(id)}`), {
				headers: buildHeaders(options.getToken),
			});
			if (!response.ok) throw await readFault(response);
			return await response.blob();
		},
		connectSocket(handlers: SocketHandlers = {}) {
			const token = options.getToken?.();
			if (!token) return Promise.reject(SOCKET_FAULTS.noToken());
			return openAuthenticatedSocket(
				endpoints.wsUrl,
				token,
				handlers,
				options.socketTimeoutMs ?? DEFAULT_SOCKET_TIMEOUT_MS,
			);
		},
	};
}
