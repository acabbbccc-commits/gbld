export function routeTimestamp(date = new Date()) {
    return new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 19).replace(/\D/g, "");
}
