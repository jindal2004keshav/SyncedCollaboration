const mongoose = require('mongoose');

const windowVersionSchema = new mongoose.Schema({
    windowId: { type: String, index: true, required: true },
    version: { type: Number, required: true, default: 0 },
    data: {
      text1: String,
      text2: String,
      text3: String,
      image: String,
      canvas: {
        type: Object,
        default: {},
      },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  }, { timestamps: true });


windowVersionSchema.index({ windowId: 1, version: 1 }, { unique: true });

const WindowVersion = mongoose.model("WindowVersion", windowVersionSchema);

module.exports = WindowVersion;
