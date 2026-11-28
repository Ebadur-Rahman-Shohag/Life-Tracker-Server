import mongoose from 'mongoose';

export const JOURNAL_MOODS = ['great', 'good', 'okay', 'low', 'rough'];

const journalEntrySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    /** UTC midnight for the calendar day (same convention as HabitEntry / PrayerEntry). */
    date: { type: Date, required: true, index: true },
    /** Validated in routes against JOURNAL_MOODS; null = unset. */
    mood: { type: String, default: null },
    /** TipTap JSON: { type: 'doc', content: [...] } */
    blocks: { type: mongoose.Schema.Types.Mixed, default: null },
    /** Denormalized plain text for hasContent / future search. */
    searchText: { type: String, default: '' },
  },
  { timestamps: true }
);

journalEntrySchema.index({ userId: 1, date: 1 }, { unique: true });

export default mongoose.model('JournalEntry', journalEntrySchema);
