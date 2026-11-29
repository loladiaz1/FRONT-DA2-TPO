import { getAuthHeaders } from "./authService";

export const API_BASE_URL = "http://localhost:8080/api";

/** Clave para el header Idempotency-Key: misma clave y mismo cuerpo = una sola operación. */
export const nuevaClaveIdempotencia = () =>
  globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const MENSAJES_POR_STATUS = {
  400: "Los datos enviados no son válidos.",
  401: "Tu sesión no es válida. Volvé a iniciar sesión.",
  403: "No tenés permisos para esta operación.",
  404: "El recurso no existe.",
  409: "La operación entra en conflicto con el estado actual.",
  412: "El pedido cambió desde que lo abriste. Recargalo y volvé a intentar.",
  429: "Demasiados intentos. Esperá unos segundos.",
};

/**
 * Hace la petición al backend.
 * - idempotencyKey: se envía como Idempotency-Key (POST, PUT, PATCH, DELETE).
 * - ifMatch: se envía como If-Match; si el recurso cambió, el backend responde 412.
 * - withEtag: devuelve { data, etag } en lugar de solo los datos.
 * Los errores usan el "detail" del Problem Details (RFC 9457) que devuelve el backend.
 */
export async function apiRequest(path, options = {}) {
  const {
    auth = true,
    credentials,
    headers: customHeaders = {},
    idempotencyKey,
    ifMatch,
    withEtag = false,
    ...requestOptions
  } = options;
  const headers = {
    ...(requestOptions.body ? { "Content-Type": "application/json" } : {}),
    ...(auth ? getAuthHeaders() : {}),
    ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    ...(ifMatch ? { "If-Match": ifMatch } : {}),
    ...customHeaders,
  };
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...requestOptions,
    headers,
    ...(credentials ? { credentials } : {}),
  });

  const etag = response.headers.get("ETag");
  const resultado = (data) => (withEtag ? { data, etag } : data);

  if (response.status === 204) {
    return resultado(null);
  }

  const contentType = response.headers.get("content-type") || "";
  const texto = await response.text();
  let data = texto;
  if (texto && contentType.includes("json")) {
    try {
      data = JSON.parse(texto);
    } catch {
      data = texto;
    }
  }

  if (!response.ok) {
    const problem = data && typeof data === "object" ? data : null;
    const message = problem
      ? problem.detail || problem.mensaje || problem.message || problem.error
      : typeof data === "string" && data.length < 300 ? data : "";
    const error = new Error(
      `${message || MENSAJES_POR_STATUS[response.status] || "La solicitud no pudo completarse"} (HTTP ${response.status})`,
    );
    error.status = response.status;
    error.problem = problem;
    throw error;
  }

  return resultado(texto ? data : null);
}
