import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Loading from "../components/Loading";
import MapaDeposito from "../components/MapaDeposito";
import { nuevaClaveIdempotencia } from "../services/api";
import { actualizarPedido, crearPedido, obtenerPedidoConEtag } from "../services/pedidoService";
import { obtenerProductos } from "../services/catalogoService";
import { formatearPrecio } from "../utils/format";
import {
  DIRECCIONES_PREDEFINIDAS,
  buscarCoordenadasPorDireccion,
} from "../utils/direccionesPredefinidas";

const nombreProducto = (producto) => producto.nombre || producto.sku;
const lineaVacia = () => ({ productoId: "", cantidad: 1 });

function CrearPedido() {
  const { id } = useParams();
  const isEditing = Boolean(id);
  const navigate = useNavigate();
  const [productos, setProductos] = useState([]);
  const [lineas, setLineas] = useState(() => [lineaVacia()]);
  const [form, setFormState] = useState({
    clienteNombre: "",
    direccionEntrega: "",
    descripcion: "",
    latitudEntrega: "",
    longitudEntrega: "",
  });
  const [etag, setEtag] = useState(null);
  // Misma clave mientras el formulario no cambie: un doble clic o un reintento crean un solo pedido.
  const idempotencyKey = useRef(nuevaClaveIdempotencia());
  const enviando = useRef(false);
  const renovarClave = () => { idempotencyKey.current = nuevaClaveIdempotencia(); };
  const setForm = (valor) => { renovarClave(); setFormState(valor); };
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    obtenerProductos()
      .then((data) => {
        if (!active) return;
        setProductos(data);
        if (isEditing) {
          return obtenerPedidoConEtag(id);
        }
        return null;
      })
      .then((resultado) => {
        if (!active || !isEditing) return;
        if (!resultado) {
          setError("Pedido no encontrado.");
          return;
        }
        const { pedido } = resultado;
        setEtag(resultado.etag);
        setFormState({
          clienteNombre: pedido.clienteNombre || "",
          direccionEntrega: pedido.direccionEntrega || "",
          descripcion: pedido.descripcion || "",
          latitudEntrega: pedido.latitudEntrega ?? "",
          longitudEntrega: pedido.longitudEntrega ?? "",
        });
        const itemsActuales = pedido.items || [];
        const cantidadesReservadas = new Map();
        itemsActuales.forEach((item) => {
          const itemId = item.productoId ?? item.producto?.id;
          if (itemId != null) {
            const key = String(itemId);
            cantidadesReservadas.set(key, (cantidadesReservadas.get(key) || 0) + (Number(item.cantidad) || 0));
          }
        });
        const lineasActuales = itemsActuales.map((item) => ({
          productoId: String(item.productoId ?? item.producto?.id ?? ""),
          cantidad: Number(item.cantidad) || 1,
        }));
        setLineas(lineasActuales.length ? lineasActuales : [lineaVacia()]);
        setProductos((actuales) => {
          const porId = new Map(actuales.map((producto) => [String(producto.id), producto]));
          itemsActuales.forEach((item) => {
            const producto = item.producto;
            const itemId = item.productoId ?? producto?.id;
            if (itemId == null) return;
            const key = String(itemId);
            const disponible = Number(porId.get(key)?.stockDisponible) || 0;
            const datosProducto = porId.get(key) || producto;
            if (datosProducto) {
              porId.set(key, {
                ...datosProducto,
                stockDisponible: disponible + (cantidadesReservadas.get(key) || 0),
              });
            }
          });
          return [...porId.values()];
        });
      })
      .catch((requestError) => {
        if (active) setError(`No se pudo cargar el pedido o el catálogo. ${requestError.message}`);
      })
      .finally(() => {
        if (active) setLoadingProducts(false);
      });

    return () => { active = false; };
  }, [id, isEditing]);

  const totalEstimado = useMemo(() => lineas.filter((linea) => linea.productoId !== "").reduce((total, linea) => {
    const producto = productos.find((item) => String(item.id) === String(linea.productoId));
    return total + (Number(producto?.precio) || 0) * linea.cantidad;
  }, 0), [lineas, productos]);

  const lineasElegidas = lineas.filter((linea) => linea.productoId !== "");

  const agregarLinea = () => {
    renovarClave();
    setLineas((current) => [...current, lineaVacia()]);
  };

  const actualizarLinea = (indice, cambios) => {
    renovarClave();
    setLineas((current) => current.map((linea, i) => (i === indice ? { ...linea, ...cambios } : linea)));
    setError("");
  };

  const quitarLinea = (indice) => {
    renovarClave();
    setLineas((current) => {
      const restantes = current.filter((_, i) => i !== indice);
      return restantes.length ? restantes : [lineaVacia()];
    });
  };

  const seleccionarEntrega = ({ latitud, longitud }) => {
    setForm((actual) => ({
      ...actual,
      latitudEntrega: latitud,
      longitudEntrega: longitud,
    }));
    setError("");
  };

  const handleDireccionChange = (nuevaDireccion) => {
    const match = buscarCoordenadasPorDireccion(nuevaDireccion);
    setForm((actual) => ({
      ...actual,
      direccionEntrega: nuevaDireccion,
      latitudEntrega: match ? match.latitud : actual.latitudEntrega,
      longitudEntrega: match ? match.longitud : actual.longitudEntrega,
    }));
    setError("");
  };

  const seleccionarDireccionRapida = (item) => {
    setForm((actual) => ({
      ...actual,
      direccionEntrega: item.direccionCompleta,
      latitudEntrega: item.latitud,
      longitudEntrega: item.longitud,
    }));
    setError("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (enviando.current) return;
    setError("");

    // Las cantidades del mismo producto en varias líneas se suman.
    const cantidades = new Map();
    lineasElegidas.forEach(({ productoId: itemId, cantidad }) => {
      cantidades.set(String(itemId), (cantidades.get(String(itemId)) || 0) + Number(cantidad));
    });
    if (cantidades.size === 0) {
      setError("Agregá al menos un producto al pedido.");
      return;
    }
    if ([...cantidades.values()].some((cantidad) => !Number.isInteger(cantidad) || cantidad < 1)) {
      setError("Cada producto tiene que tener una cantidad entera mayor a cero.");
      return;
    }
    const stockInsuficiente = [...cantidades.entries()].some(([itemId, cantidad]) => {
      const producto = productos.find((item) => String(item.id) === itemId);
      return !producto || cantidad > Number(producto.stockDisponible);
    });
    if (stockInsuficiente) {
      setError("La cantidad solicitada supera el stock disponible. Actualizá el catálogo e intentá nuevamente.");
      return;
    }

    // Coordenadas: las del mapa o las del catálogo de direcciones; si no hay, el backend
    // las resuelve con su propio catálogo de direcciones de CABA.
    let latitudEntrega = form.latitudEntrega === "" ? null : Number(form.latitudEntrega);
    let longitudEntrega = form.longitudEntrega === "" ? null : Number(form.longitudEntrega);
    if (latitudEntrega === null || longitudEntrega === null) {
      const match = buscarCoordenadasPorDireccion(form.direccionEntrega);
      latitudEntrega = match ? match.latitud : null;
      longitudEntrega = match ? match.longitud : null;
    }
    if (latitudEntrega !== null && (!Number.isFinite(latitudEntrega) || latitudEntrega < -90 || latitudEntrega > 90
        || !Number.isFinite(longitudEntrega) || longitudEntrega < -180 || longitudEntrega > 180)) {
      setError("El punto de entrega no es válido. Elegilo de nuevo en el mapa o en las sugerencias.");
      return;
    }

    enviando.current = true;
    setSaving(true);
    try {
      const payload = {
        clienteNombre: form.clienteNombre.trim(),
        direccionEntrega: form.direccionEntrega.trim(),
        latitudEntrega,
        longitudEntrega,
        items: [...cantidades.entries()].map(([itemId, cantidad]) => ({ productoId: Number(itemId), cantidad })),
      };
      const descripcion = form.descripcion.trim();
      if (descripcion) payload.descripcion = descripcion;
      const pedido = isEditing
        ? await actualizarPedido(id, payload, etag, idempotencyKey.current)
        : await crearPedido(payload, idempotencyKey.current);
      navigate(`/pedidos/${pedido?.id || id}`);
    } catch (requestError) {
      setError(`No se pudo ${isEditing ? "guardar" : "crear"} el pedido. ${requestError.message}`);
    } finally {
      enviando.current = false;
      setSaving(false);
    }
  };

  return (
    <section>
      <div className="page-heading">
        <div>
          <h1>{isEditing ? "Editar pedido" : "Crear pedido"}</h1>
          <p>Seleccioná productos del catálogo; el backend calcula el total y reserva el stock.</p>
        </div>
      </div>

      {loadingProducts ? <Loading message="Cargando catálogo..." /> : (
        <form className="form-card" onSubmit={handleSubmit}>
          <label htmlFor="clienteNombre">
            Nombre del cliente
            <input
              id="clienteNombre"
              value={form.clienteNombre}
              onChange={(event) => setForm({ ...form, clienteNombre: event.target.value })}
              autoComplete="name"
              required
            />
          </label>

          <label htmlFor="direccionEntrega">
            Dirección de entrega
            <input
              id="direccionEntrega"
              list="direcciones-sugeridas"
              value={form.direccionEntrega}
              onChange={(event) => handleDireccionChange(event.target.value)}
              placeholder="Ej: Av. Federico Lacroze 3496, Colegiales"
              autoComplete="street-address"
              required
            />
            <datalist id="direcciones-sugeridas">
              {DIRECCIONES_PREDEFINIDAS.map((item) => (
                <option key={item.id} value={item.direccionCompleta}>
                  {item.barrio} ({item.latitud}, {item.longitud})
                </option>
              ))}
            </datalist>
            <span className="field-hint">
              Escribí la dirección (se autocompleta con las 10 ubicaciones de CABA) o elegí un punto en el mapa.
            </span>
          </label>

          <label htmlFor="descripcion">
            Descripción
            <input
              id="descripcion"
              value={form.descripcion}
              onChange={(event) => setForm({ ...form, descripcion: event.target.value })}
              maxLength={255}
              placeholder={isEditing ? "" : "Opcional: si la dejás vacía se genera con el cliente y la dirección"}
            />
          </label>

          <div style={{ margin: "4px 0 16px 0" }}>
            <span style={{ fontSize: "12px", color: "var(--text-secondary)", display: "block", marginBottom: "6px" }}>
              📍 Direcciones frecuentes de entrega (clic para autocompletar):
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {DIRECCIONES_PREDEFINIDAS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="button button--secondary"
                  style={{ fontSize: "11px", padding: "4px 8px" }}
                  onClick={() => seleccionarDireccionRapida(item)}
                >
                  {item.direccion} ({item.barrio})
                </button>
              ))}
            </div>
          </div>

          <section className="section">
            <div className="section-header"><h2>Ubicación y recorrido de entrega</h2></div>
            <MapaDeposito
              direccionEntrega={form.direccionEntrega}
              latitudEntrega={form.latitudEntrega}
              longitudEntrega={form.longitudEntrega}
              onSeleccionarEntrega={seleccionarEntrega}
            />
            <p className="field-hint" style={{ marginTop: "6px" }}>
              {form.latitudEntrega !== "" && form.longitudEntrega !== ""
                ? `Punto seleccionado: ${Number(form.latitudEntrega).toFixed(5)}, ${Number(form.longitudEntrega).toFixed(5)}`
                : "Hacé clic en el mapa o seleccioná una dirección arriba para marcar la entrega."}
            </p>
          </section>

          <div className="order-lines">
            <h2>Productos del pedido</h2>
            {lineas.map((linea, indice) => {
              const producto = productos.find((item) => String(item.id) === String(linea.productoId));
              const stock = Number(producto?.stockDisponible) || 0;
              const excedeStock = producto && linea.cantidad > stock;
              return (
                <div className="order-line" key={indice}>
                  <label htmlFor={`producto-${indice}`}>
                    Producto {indice + 1}
                    <select
                      id={`producto-${indice}`}
                      value={linea.productoId}
                      onChange={(event) => actualizarLinea(indice, { productoId: event.target.value })}
                      disabled={productos.length === 0}
                    >
                      <option value="">Seleccioná un producto</option>
                      {productos.map((item) => (
                        <option key={item.id} value={item.id} disabled={Number(item.stockDisponible) <= 0}>
                          {item.sku} · {nombreProducto(item)} · {formatearPrecio(item.precio, item.moneda)} · Stock: {item.stockDisponible}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="order-line__quantity" htmlFor={`cantidad-${indice}`}>
                    Cantidad
                    <input
                      id={`cantidad-${indice}`}
                      type="number"
                      min="1"
                      step="1"
                      value={linea.cantidad}
                      onChange={(event) => actualizarLinea(indice, { cantidad: Number(event.target.value) })}
                    />
                  </label>
                  {lineas.length > 1 && (
                    <button
                      type="button"
                      className="button button--danger-link"
                      onClick={() => quitarLinea(indice)}
                      aria-label={`Quitar el producto ${indice + 1}`}
                    >
                      Quitar
                    </button>
                  )}
                  {excedeStock && <span className="field-hint field-hint--error">Stock insuficiente.</span>}
                </div>
              );
            })}
            <button type="button" className="button button--secondary" onClick={agregarLinea}>
              Agregar otro producto
            </button>
            {lineasElegidas.length > 0 && (
              <p className="order-estimate">
                Estimación informativa: <strong>{formatearPrecio(totalEstimado)}</strong>
                <span>El total definitivo lo calcula el backend.</span>
              </p>
            )}
          </div>

          <p className="order-preview">
            Al confirmar, el backend valida el stock y lo reserva como parte del checkout. No reserves stock manualmente antes.
          </p>
          {error && <p className="message message--error" role="alert">{error}</p>}

          <div className="form-actions">
            <Link className="button button--secondary" to="/pedidos">Cancelar</Link>
            <button className="button button--primary" type="submit" disabled={saving || loadingProducts}>
              {saving ? (isEditing ? "Guardando..." : "Creando...") : (isEditing ? "Guardar cambios" : "Crear pedido")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export default CrearPedido;
