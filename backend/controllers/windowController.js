const Window = require("../models/windowModel");
const WindowVersion = require("../models/windowVersionModel");
const HttpError = require("../models/httpError");

const handleGetLatestVersion = async (req, res, next) => {
  console.log("handleGetLatestVersion called");
  const windowId = req.params.windowid;
  const userId = req.user?._id;

  if (!windowId) return next(new HttpError("windowId is required", 400));
  if (!userId) return next(new HttpError("Unauthorized", 401));

  try {
    //find window 
    let window = await Window.findOne({ windowId });

    // if no window -> create window + version 0
    if (!window) {
      window = await Window.create({
        windowId,
        latestVersion: 0,
        latestVersionId: null,
      });

      const versionDoc = await WindowVersion.create({
        windowId,
        version: 0,
        data: { text1: "", text2: "", text3: "", image: "" },
        createdBy: userId,
      });

      window.latestVersion = 0;
      window.latestVersionId = versionDoc._id;
      await window.save();

      return res.status(200).json({
        success: true,
        message: "Window created successfully",
        data: { window: versionDoc },
      });
    }

    // window exists -> return latest by pointer
    if (window.latestVersionId) {
      const latest = await WindowVersion.findById(window.latestVersionId);

      if (latest) {
        return res.status(200).json({
          success: true,
          message: "Latest version fetched successfully",
          data: { window: latest },
        });
      }
    }

    // fallback: if pointer missing -> recreate version 0
    const versionDoc = await WindowVersion.create({
      windowId,
      version: 0,
      data: { text1: "", text2: "", text3: "", image: "" },
      createdBy: userId,
    });

    window.latestVersion = 0;
    window.latestVersionId = versionDoc._id;
    await window.save();

    return res.status(200).json({
      success: true,
      message: "Latest version recreated successfully",
      data: { window: versionDoc },
    });
  } catch (err) {
    console.log("Internal error while getting latest version", err);
    return next(new HttpError("Internal error while getting latest version", 500));
  }
};

const handleUpdate = async (data, io, windowId) => {
  console.log("handleUpdate called with data: ", data);
  
  try {
    const { type, value, _id: userId, componentName } = data;
    const windowIdFromData = componentName || windowId;

    if (!windowIdFromData) {
      return {
        success: false,
        error: "windowId is required"
      };
    }

    if (!userId) {
      return {
        success: false,
        error: "User ID is required"
      };
    }

    if (data.baseVersion === undefined || data.baseVersion === null) {
      return {
        success: false,
        error: "baseVersion is required from client"
      };
    }

    const baseVersion = data.baseVersion;

    //  Fetch Window meta doc for windowId
    let window = await Window.findOne({ windowId: windowIdFromData });

    // If not exists → create window + create version 0
    if (!window) {
      window = await Window.create({
        windowId: windowIdFromData,
        latestVersion: 0,
        latestVersionId: null,
      });

      const versionDoc = await WindowVersion.create({
        windowId: windowIdFromData,
        version: 0,
        data: { text1: "", text2: "", text3: "", image: null },
        createdBy: userId,
      });

      window.latestVersion = 0;
      window.latestVersionId = versionDoc._id;
      await window.save();
    }

    // Compare versions
    const latestVersion = window.latestVersion;

    // If baseVersion !== latestVersion → CONFLICT
    if (baseVersion !== latestVersion) {
      // Fetch latest version doc via latestVersionId
      const latestVersionDoc = await WindowVersion.findById(window.latestVersionId);
      
      if (!latestVersionDoc) {
        return {
          success: false,
          error: "Latest version document not found"
        };
      }

      // Return conflict ACK with latest {version, data}
      return {
        success: false,
        conflict: true,
        version: latestVersionDoc.version,
        data: latestVersionDoc.data,
        message: "Version conflict: window has been updated by another user"
      };
    }

    // If version matches → SUCCESS update
    // Fetch latest version doc via pointer
    const latestVersionDoc = await WindowVersion.findById(window.latestVersionId);
    
    if (!latestVersionDoc) {
      return {
        success: false,
        error: "Latest version document not found"
      };
    }

    // Create a new version doc
    const newVersion = latestVersion + 1;
    
    // Create patch from the update
    const patch = {};
    if (type === 'text1') patch.text1 = value;
    if (type === 'text2') patch.text2 = value;
    if (type === 'text3') patch.text3 = value;
    if (type === 'image') patch.image = value;

    // Merge latest data with patch
    // Handle both Mongoose documents and plain objects
    const latestData = latestVersionDoc.data.toObject ? latestVersionDoc.data.toObject() : latestVersionDoc.data;
    const newData = {
      ...latestData,
      ...patch
    };

    // Create new version document
    const newVersionDoc = await WindowVersion.create({
      windowId: windowIdFromData,
      version: newVersion,
      data: newData,
      createdBy: userId,
    });

    // Step 6: Update Window pointer atomically
    window.latestVersion = newVersion;
    window.latestVersionId = newVersionDoc._id;
    await window.save();

    // Prepare the new window object for broadcasting
    const newWindow = {
      windowId: windowIdFromData,
      version: newVersion,
      data: newData,
      _id: newVersionDoc._id,
      createdAt: newVersionDoc.createdAt,
      updatedAt: newVersionDoc.updatedAt
    };

    // Broadcast the new state to everyone else in that room
    if (io) {
      console.log("Broadcasting windowUpdated to room: ", windowIdFromData);
      io.to(windowIdFromData).emit("windowUpdated", {
        windowId: windowIdFromData,
        window: newWindow,
        type: type,
        updatedBy: userId
      });
    }

    // Return ACK to sender with latest snapshot
    return {
      success: true,
      window: newWindow,
      version: newVersion
    };

  } catch (err) {
    console.error("Error in handleUpdate:", err);
    return {
      success: false,
      error: "Internal error while updating window",
      message: err.message
    };
  }
}

module.exports = { handleGetLatestVersion, handleUpdate };
