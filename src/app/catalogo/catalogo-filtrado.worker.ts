import { procesarEnWorker, type RespuestaFiltro, type SolicitudFiltro } from './catalogo-filtrado';

// Worker local: no realiza solicitudes de red ni conserva resultados fuera de la sesión de la vista.
const contexto = self as unknown as {
  onmessage: ((evento: MessageEvent<SolicitudFiltro>) => void) | null;
  postMessage: (respuesta: RespuestaFiltro) => void;
};

contexto.onmessage = (evento) => {
  contexto.postMessage(procesarEnWorker(evento.data));
};
