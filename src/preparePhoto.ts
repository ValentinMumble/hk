import {cutOut, shownBox} from './cutOut';

/** Read at this size to cut the background out, then sent at most this big: four times what the page shows. */
const WORK_PX = 1000;
const SENT_PX = 600;

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot read pictures');
  context.imageSmoothingQuality = 'high';

  return {canvas, context};
};

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.85));

/** WebP where the browser makes it. Safari does not: it gives a PNG, or a much smaller JPEG when nothing shows through. */
const encode = async (canvas: HTMLCanvasElement, isOpaque: boolean) => {
  let blob = await toBlob(canvas, 'image/webp');
  if ('image/webp' !== blob?.type && isOpaque) blob = await toBlob(canvas, 'image/jpeg');
  if (!blob) throw new Error('This picture could not be saved');

  return blob;
};

const base64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));

  return window.btoa(text);
};

export type PreparedPhoto = {
  base64: string;
  /** To show it before it is saved; the form gives it back when it is done. */
  address: string;
  /** Its plain background was cleared. */
  isCut: boolean;
};

/** A chosen picture, small enough to send: its plain background cleared (if asked, and if it has one) and cropped to the piece. */
export const preparePhoto = async (file: Blob, wantsCut: boolean): Promise<PreparedPhoto> => {
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file);
  } catch {
    throw new Error('This picture cannot be read: try a JPEG or a PNG');
  }
  const scale = Math.min(1, WORK_PX / Math.max(picture.width, picture.height));
  const work = canvasOf(picture.width * scale, picture.height * scale);
  work.context.drawImage(picture, 0, 0, work.canvas.width, work.canvas.height);
  picture.close();

  const pixels = work.context.getImageData(0, 0, work.canvas.width, work.canvas.height);
  const isCut = wantsCut && cutOut(pixels);
  if (isCut) work.context.putImageData(pixels, 0, 0);
  const box = shownBox(pixels);
  if (!box) throw new Error('Nothing shows on this picture');

  const fit = Math.min(1, SENT_PX / Math.max(box.width, box.height));
  const sent = canvasOf(box.width * fit, box.height * fit);
  sent.context.drawImage(
    work.canvas,
    box.left,
    box.top,
    box.width,
    box.height,
    0,
    0,
    sent.canvas.width,
    sent.canvas.height,
  );
  const isOpaque = !isCut && pixels.data.every((value, at) => 3 !== at % 4 || value > 250);
  const blob = await encode(sent.canvas, isOpaque);

  return {base64: await base64(blob), address: URL.createObjectURL(blob), isCut};
};
