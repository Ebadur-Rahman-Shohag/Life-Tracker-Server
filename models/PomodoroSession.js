import mongoose from 'mongoose';

const pomodoroSessionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    completedAt: { type: Date, required: true, index: true },
    durationMinutes: { type: Number, required: true, min: 1, max: 60 },
    label: { type: String, trim: true, default: '', maxlength: 200 },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
  },
  { timestamps: true }
);

pomodoroSessionSchema.index({ userId: 1, completedAt: -1 });

export default mongoose.model('PomodoroSession', pomodoroSessionSchema);
