const mongoose = require('mongoose');

const ChunkSchema = new mongoose.Schema(
  {
    repoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Repo', required: true, index: true },
    filePath: { type: String, required: true },
    fileHash: { type: String },
    language: { type: String, required: true },
    content: { type: String, required: true },
    hash: { type: String, required: true },
    tokenCount: { type: Number, required: true },
    embedding: {
      type: [Number],
      default: [],
    },
    embeddedAt: { type: Date },
  },
  {
    timestamps: true,
  }
);

ChunkSchema.index({ repoId: 1, filePath: 1 });

module.exports = mongoose.model('Chunk', ChunkSchema);

