const mongoose = require('mongoose');

const windowSchema = new mongoose.Schema({
    windowId: { type: String, unique: true, index: true },
    latestVersion: { type: Number, default: 0 },
    latestVersionId: { type: mongoose.Schema.Types.ObjectId, ref: "WindowVersion" },
  }, { timestamps: true });

const Window = mongoose.model("Window", windowSchema);

module.exports = Window;