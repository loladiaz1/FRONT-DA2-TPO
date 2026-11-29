import { apiRequest, nuevaClaveIdempotencia } from "./api";

export const obtenerPedidos = async () => {
  return apiRequest("/pedido");
};

/** Devuelve { pedido, etag } o null si no existe. El etag se usa como If-Match al editar. */
export const obtenerPedidoConEtag = async (id) => {
  try {
    const { data, etag } = await apiRequest(`/pedido/${id}`, { withEtag: true });
    return { pedido: data, etag };
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
};

export const obtenerPedidoPorId = async (id) => (await obtenerPedidoConEtag(id))?.pedido ?? null;

/** POST con Idempotency-Key: un doble clic o un reintento con la misma clave crea un solo pedido. */
export const crearPedido = async (pedido, idempotencyKey = nuevaClaveIdempotencia()) => {
  return apiRequest("/pedido", {
    method: "POST",
    body: JSON.stringify(pedido),
    idempotencyKey,
  });
};

/** PUT con If-Match: si otro usuario modificó el pedido desde que se leyó, el backend responde 412. */
export const actualizarPedido = async (id, pedido, etag, idempotencyKey = nuevaClaveIdempotencia()) => {
  return apiRequest(`/pedido/${id}`, {
    method: "PUT",
    body: JSON.stringify(pedido),
    ifMatch: etag,
    idempotencyKey,
  });
};

/** Transición del patrón State. Una transición inválida devuelve 409 con el motivo. */
export const cambiarEstadoPedido = async (id, accion, idempotencyKey = nuevaClaveIdempotencia()) => {
  return apiRequest(`/pedido/${id}/estado?accion=${encodeURIComponent(accion)}`, {
    method: "PATCH",
    idempotencyKey,
  });
};

export const eliminarPedido = async (id, idempotencyKey = nuevaClaveIdempotencia()) => {
  await apiRequest(`/pedido/${id}`, { method: "DELETE", idempotencyKey });
  return true;
};
