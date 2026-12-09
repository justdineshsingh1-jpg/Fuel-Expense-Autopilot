import { NextResponse } from 'next/server';
import { getOrderedStorageTargets } from '@/lib/failoverManager';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    if (!file) return NextResponse.json({ detail: 'No file' }, { status: 400 });

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const fileName = `${Date.now()}_${file.name}`;

    const targets = await getOrderedStorageTargets();
    let lastError: any = null;

    for (const target of targets) {
      try {
        const { error } = await target.client.storage
          .from(target.bucket)
          .upload(`uploads/${fileName}`, buffer, {
            contentType: file.type,
            upsert: false,
          });
        if (error) {
          lastError = error;
          continue;
        }
        const { data: publicUrlData } = target.client.storage
          .from(target.bucket)
          .getPublicUrl(`uploads/${fileName}`);

        return NextResponse.json({
          url: publicUrlData.publicUrl,
          storageNode: target.id,
        });
      } catch (innerErr) {
        lastError = innerErr;
      }
    }

    throw lastError || new Error('All storage targets failed');
  } catch (e: any) {
    return NextResponse.json({ detail: e.message }, { status: 500 });
  }
}
