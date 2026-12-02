/**
 * Normalizes and validates an external HTTP/HTTPS URL entered for a flight web link.
 * Rejects unsafe schemes (e.g., javascript:, data:) and auto-prepends https:// when omitted.
 */
export function normalizeFlightWebUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  // Reject any explicit non-http(s) scheme (e.g., javascript:, data:, file:, vbscript:)
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return undefined;
    }
  }

  const candidate = schemeMatch ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      // Allow localhost with optional port for local/intranet web tools
      if (parsed.hostname !== 'localhost') {
        return undefined;
      }
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function isValidFlightWebUrlInput(raw?: string | null): boolean {
  if (!raw || !raw.trim()) return true;
  return Boolean(normalizeFlightWebUrl(raw));
}
