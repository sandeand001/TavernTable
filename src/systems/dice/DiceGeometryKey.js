const keys = new Map();

export function diceGeometryKey(path) {
  if (!keys.has(path))
    keys.set(
      path,
      (async () => {
        if (!globalThis.crypto?.subtle)
          throw new Error('Shared physical dice require a secure browser origin');
        const response = await fetch(path);
        if (!response.ok) throw new Error('The shared dice model could not be verified');
        const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        return Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join('');
      })().catch((error) => {
        keys.delete(path);
        throw error;
      })
    );
  return keys.get(path);
}
