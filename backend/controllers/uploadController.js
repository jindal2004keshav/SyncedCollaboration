const cloudinary = require('cloudinary').v2;
const HttpError = require('../models/httpError');
const multer = require('multer');

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const storage = multer.memoryStorage();
const upload = multer({ 
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 } 
});

const handleImageUpload = async (req, res, next) => {
  console.log("handleImageUpload called with req.file: ");
  try {
    if (!req.file) {
      return next(new HttpError("No image file provided", 400));
    }

    const base64Image = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;

    const result = await cloudinary.uploader.upload(base64Image, {
      folder: 'synced-collaboration',
      resource_type: 'auto' // Automatically detect image/video
    });
    console.log("image Url: ", result.secure_url);
    return res.status(200).json({
      success: true,
      message: "Image uploaded successfully",
      data: {
        imageUrl: result.secure_url,
        publicId: result.public_id
      }
    });
  } catch (err) {
    console.error("Error uploading image to Cloudinary:", err);
    return next(new HttpError("Failed to upload image", 500));
  }
};

module.exports = { handleImageUpload, upload };
