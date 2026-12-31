import { Schema, model, type InferSchemaType } from 'mongoose';

const pdfFileSchema = new Schema(
  {
    ownerId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    fileName: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    pageCount: { type: Number },
    // Points to the file bytes stored in GridFS (collection "pdfFiles").
    storageFileId: { type: Schema.Types.ObjectId, required: true },
    // Text pulled from the PDF so AI features can read it without parsing again.
    extractedText: { type: String, default: '' },
    textStatus: { type: String, enum: ['ready', 'empty', 'failed'] },
    textTruncated: { type: Boolean, default: false },
  },
  { timestamps: true },
);

pdfFileSchema.index({ ownerId: 1, createdAt: -1 });

export type PdfFileRecord = InferSchemaType<typeof pdfFileSchema>;
export const PdfFileModel = model('PdfFile', pdfFileSchema);
