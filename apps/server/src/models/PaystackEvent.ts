import { Schema, model, type InferSchemaType } from 'mongoose';

const paystackEventSchema = new Schema(
  {
    eventId: { type: String, required: true, unique: true, index: true },
    type: { type: String },
  },
  { timestamps: true },
);

export type PaystackEventRecord = InferSchemaType<typeof paystackEventSchema>;
export const PaystackEventModel = model('PaystackEvent', paystackEventSchema);
