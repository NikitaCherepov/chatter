export type ImageCrop = { x: number; y: number; width: number; height: number };
export type ImageView = {
  step?: number;
  url: string; width: number; height: number; crop?: ImageCrop;
  detail_url?: string; detail_expires_at?: number; expires_at?: number;
};

export type DirectToolImage = {
  base64: string;
  mimeType: string;
  question: string;
  localUrl?: string;
};

export const buildToolImageMessage = (images: DirectToolImage[]) => ({
  role: 'user',
  content: [
    {
      type: 'text',
      text: images.map((image, index) => `Image ${index + 1}: ${image.question}`).join('\n'),
    },
    ...images.map(image => ({
      type: 'image_url',
      image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
    })),
  ],
});
