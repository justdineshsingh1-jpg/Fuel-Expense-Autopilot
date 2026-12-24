import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Standard eSSL / ZKTeco ADMS heartbeat poll: GET /iclock/getrequest?SN=...
 */
export async function GET() {
  return new NextResponse('OK', {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
