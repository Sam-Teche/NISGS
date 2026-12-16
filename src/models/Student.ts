import mongoose, { Schema, Document } from "mongoose";

export type StudentPart = number | "Alumni";

export interface IStudent extends Document {
  matricNumber: string;
  surname: string;
  firstName: string;
  email: string;
  part: StudentPart;
  photo?: string;
  isActive: boolean;
  emailNotifications: boolean;
  excludedAnnouncements: mongoose.Types.ObjectId[];
  createdAt: Date;
}

const StudentSchema = new Schema<IStudent>({
  matricNumber: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    trim: true,
  },
  surname: { type: String, required: true, trim: true },
  firstName: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  part: {
    type: Schema.Types.Mixed,
    required: true,
    validate: {
      validator: (v: unknown) =>
        v === "Alumni" ||
        (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5),
      message: 'part must be a number from 1 to 5, or "Alumni"',
    },
  },
  photo: { type: String, default: null },
  isActive: { type: Boolean, default: true },
  emailNotifications: { type: Boolean, default: true },
  excludedAnnouncements: [{ type: Schema.Types.ObjectId, ref: "Announcement" }],
  createdAt: { type: Date, default: Date.now },
});

export default mongoose.model<IStudent>("Student", StudentSchema);
