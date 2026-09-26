// PDFの文字を取る。画像だけの請求書や壊れたファイルは空文字にする。

import { extractText } from 'unpdf';

export async function pdfPlainText(bytes: Uint8Array): Promise<string> {
  try {
    const result = await extractText(new Uint8Array(bytes), { mergePages: true });
    return result.text.trim();
  } catch {
    return '';
  }
}
