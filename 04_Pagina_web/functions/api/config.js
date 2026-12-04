// Datos públicos para conectarse al broker (no hay secretos: el broker es público y los comandos van firmados).
export const onRequestGet = ({ env }) =>
  Response.json({ mqttWss: env.MQTT_WSS, prefijo: env.MQTT_PREFIJO }, { headers: { "Cache-Control": "public, max-age=300" } });
