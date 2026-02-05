const express = require("express");
const dotenv = require("dotenv");
dotenv.config();
const http = require("http");
const {Server} = require("socket.io");
const cookieParser = require("cookie-parser");
const connectMongoDB = require("./utils/connection");
const HttpError = require("./models/httpError");
const userRoutes = require("./routes/userRoutes");
const windowRoutes = require("./routes/windowRoutes");
const { handleUpdate } = require("./controllers/windowController");

const app = express();

const cors = require("cors");
app.use(cors({
    origin: process.env.FRONTEND_URL || "http://10.24.124.219:5173",
    credentials: true
}));

app.use(express.urlencoded());
app.use(express.json());
app.use(cookieParser());

app.use("/api/v1/users", userRoutes);
app.use("/api/v1/windows", windowRoutes);

app.use((req, res, next) => {
    return next(new HttpError("Could not find this   route", 404));
});

// Global Error Handler
app.use((error, req, res, next) => {
    if (res.headerSent) {
      return next(error);
    }
    const status = typeof error.code === 'number' ? error.code : 500;
    res.status(status || 500);
    res.json({ message: error.message || "An unknown error occurred!" });
});

const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: process.env.FRONTEND_URL || "http://10.24.124.219:5173",
        credentials: true
    },
    maxHttpBufferSize: 1e8,
})

const clientToRoom = new Map();
const roomToClients = new Map();
const windowLocks = new Map(); // windowId -> Promise

function enqueueWindowUpdate(windowId, taskFn) {
  const last = windowLocks.get(windowId) || Promise.resolve();

  const next = last
    .then(() => taskFn())
    .catch((err) => {
      console.log("Window update error:", err);
    })
    .finally(() => {
      // cleanup if this is the last known promise
      if (windowLocks.get(windowId) === next) {
        windowLocks.delete(windowId);
      }
    });

  windowLocks.set(windowId, next);
  return next;
}

// const dataRequesters = new Set();

io.on('connection', (socket) => {
    console.log("A user connected");

    socket.on("disconnect", () => {
        console.log("User disconnected");
        // dataRequesters.delete(socket.id);
    })

    socket.on("message", (data, ack) => {
        // console.log("Message received: ", data);
        const windowId = data.componentName;
        const currentRoom = clientToRoom.get(socket.id);
        
        // Normalize comparison: extract windowId from path if it's a full path
        const normalizedRoom = currentRoom ? currentRoom.split("/").pop() : null;
        const normalizedWindowId = windowId ? windowId.split("/").pop() : null;
        
        console.log("Comparing windowId:", normalizedWindowId, "with room:", normalizedRoom);
        
        // Allow if windowId matches the room, or if no room is set yet (first message)
        if(normalizedWindowId === normalizedRoom || !currentRoom) {
            enqueueWindowUpdate(windowId, async () => {
                const result = await handleUpdate(data, io, windowId);
                if (ack && typeof ack === 'function') {
                    ack(result);
                }
            });
        } else {
            console.log("WindowId mismatch - windowId:", normalizedWindowId, "room:", normalizedRoom);
            // Still send error ACK if provided
            if (ack && typeof ack === 'function') {
                ack({
                    success: false,
                    error: "Window ID does not match current room"
                });
            }
        }
    })

    socket.on("routeChanged", (componentName) => {
        const currentRoom = clientToRoom.get(socket.id);
        console.log("Component changed from: ",currentRoom, "to: ", componentName.path, " with socket id: ", socket.id);
        clientToRoom.set(socket.id, componentName.path);
        if(currentRoom) {
            socket.leave(currentRoom);
        }
        socket.join(componentName.path);
        if(roomToClients.has(currentRoom)) {
            roomToClients.get(currentRoom).delete(socket.id);
            if(roomToClients.get(currentRoom).size === 0) {
                roomToClients.delete(currentRoom);
            }
        }
        if(roomToClients.has(componentName.path)) {
            roomToClients.get(componentName.path).add(socket.id);
            // dataRequesters.add({socketId: socket.id, componentName: componentName.path});
        } else {
            roomToClients.set(componentName.path, new Set([socket.id]));
        }
        // socket.to(componentName.path).emit("message", {isSyncData: true});
    })

    socket.on("selectionChange", (data) => {
        console.log("Selection change received: ", data);
        io.to(clientToRoom.get(socket.id)).emit("selectionChange", data);
    })
});

// server.listen(process.env.SOCKET_PORT || 8080, () => console.log("Server started on port 8080"));

async function start() {
  try {
      await connectMongoDB(process.env.MONGODB_URI);
      server.listen(process.env.SOCKET_PORT || 8080, "0.0.0.0", () =>
        console.log("Listening on", process.env.SOCKET_PORT || 8080)
      );      
  } catch (err) {
    console.error("Mongo connection failed:", err);
    process.exit(1);
  }
}

start();