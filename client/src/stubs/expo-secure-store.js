/**
 * Web stub for expo-secure-store.
 * Falls back to localStorage so tokens and settings persist across page reloads.
 * Data is NOT encrypted on web (acceptable for a local dev/demo environment).
 */
const PREFIX = '__secure_store__';

export async function getItemAsync(key) {
  try {
    return localStorage.getItem(PREFIX + key) ?? null;
  } catch {
    return null;
  }
}

export async function setItemAsync(key, value) {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {}
}

export async function deleteItemAsync(key) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {}
}

// Legacy synchronous aliases used internally by some expo-secure-store builds
export async function getValueWithKeyAsync(key) {
  return getItemAsync(key);
}

export async function setValueWithKeyAsync(value, key) {
  return setItemAsync(key, value);
}

export async function deleteValueWithKeyAsync(key) {
  return deleteItemAsync(key);
}

export default {
  getItemAsync,
  setItemAsync,
  deleteItemAsync,
  getValueWithKeyAsync,
  setValueWithKeyAsync,
  deleteValueWithKeyAsync,
};
