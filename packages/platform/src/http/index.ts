// @lifewright/platform/http: request hardening, pure (no secret, no database). The app's src/start.ts and
// its routes import from here, or from what its platform.server.ts built with these factories.

export {
	BACKUP_MAX,
	type BodyLimitOptions,
	type BodyLimits,
	carriesBody,
	COMPUTER_MAX,
	createBodyLimits,
	DEFAULT_MAX,
	type HandlerType,
	KNOWLEDGE_MAX,
	MCP_MAX,
	SERVER_FN_MAX,
	UPLOAD_MAX,
} from "./body-limit";
export { cacheControlFor } from "./cache";
export {
	COMPRESS_MIN_BYTES,
	compressibleType,
	compressResponse,
	compressStream,
	type Encoding,
	pickEncoding,
} from "./compress";
export {
	FORM_MAX,
	jsonResponse,
	plainResponse,
	readBody,
	readJsonBody,
	readTextBody,
} from "./json-body";
export { loggable } from "./loggable";
export { networkOf } from "./network";
export {
	clientIp,
	clientNetwork,
	createLimiter,
	type Limiter,
	type LimiterOptions,
} from "./rate-limit";
export { crossSiteRefusal, isSameOrigin } from "./same-origin";
export {
	contentSecurityPolicy,
	newNonce,
	type SecurityPolicy,
	securityHeaders,
} from "./security-headers";
export {
	createErrorPolicy,
	type ErrorPolicy,
	GENERIC_ERROR,
	serovalErrorName,
	SignedOut,
	UserError,
	validationMessage,
} from "./server-fn-errors";
export {
	createServerFnGate,
	type GateOptions,
	isPlainPayload,
	isServerFnId,
	SERVER_FN_BASE,
	type ServerFnGate,
	serverFnPayloadRefusal,
} from "./server-fn-gate";
