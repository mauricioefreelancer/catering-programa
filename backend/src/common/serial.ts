/** Serial de máquina sin separadores: se quitan guiones, comas, puntos, espacios y cualquier otro símbolo. */
export const normalizarSerial = (s: unknown): string => String(s ?? '').replace(/[^0-9A-Za-z]/g, '');
