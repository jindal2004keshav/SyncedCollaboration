const mongoose = require('mongoose');

const messagesSchema = new mongoose.Schema({
    windowId: {type: String, required: true},
    text1: {type: String, required: true},
    text2: {type: String, required: true},
    text3: {type: String, required: true},
    image: {type: String, required: true}
}, {
    timestamps: true
});

const Messages = mongoose.model('Messages', messagesSchema);

module.exports = Messages;