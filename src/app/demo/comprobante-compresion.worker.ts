import { capacidadesGlobales, comprimirImagen, type RespuestaCompresion, type SolicitudCompresion } from './comprobante-compresion';

const contexto = self as unknown as {
  onmessage: ((evento: MessageEvent<SolicitudCompresion>) => void) | null;
  postMessage: (respuesta: RespuestaCompresion) => void;
};

contexto.onmessage = async (evento) => {
  const { id, archivo, nombre, tipo } = evento.data;
  contexto.postMessage(await comprimirImagen({ id, archivo, nombre, tipo }, capacidadesGlobales(self)));
};
