import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const PROBE_TIMEOUT_MS = 50_000;

function getBackendHealthUrl(): string | undefined {
  const configuredUrl =
    process.env.BACKEND_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_URL;
  if (!configuredUrl) return undefined;

  try {
    const url = new URL(configuredUrl.trim());
    url.pathname = url.pathname.replace(/\/?v1\/?$/, '') || '/';
    url.search = '';
    url.hash = '';
    return new URL('/health', url).toString();
  } catch {
    return undefined;
  }
}

/** Allows a sleeping backend time to wake during an uncached health request. */
export async function GET() {
  const healthUrl = getBackendHealthUrl();
  if (!healthUrl) return unavailable();

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(healthUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    return response.ok ? available() : unavailable();
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timeoutId);
  }
}

export function HEAD() {
  return GET();
}

function available() {
  return new NextResponse(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function unavailable() {
  return new NextResponse(null, {
    status: 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
