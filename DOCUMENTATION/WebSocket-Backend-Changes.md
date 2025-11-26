# WebSocket Backend Server Changes Required

## Overview
To support persistent chat history and unique room IDs, the WebSocket backend server needs to be updated to:
1. Use `conversation_id` (chatId) as the room identifier instead of `item-${itemId}`
2. Load message history from the database when a user joins a room
3. Save messages to the database when they are sent

## Required Changes

### 1. Update `join_room` Handler

**Current behavior**: Room ID is `item-${itemId}`

**New behavior**: Room ID should be the `conversation_id` (chatId) from the database

```javascript
// Example implementation
socket.on('join_room', async (data) => {
  const { roomId, userId, username } = data;
  
  try {
    // roomId is now the conversation_id (chatId) from database
    // Load message history from database
    const messages = await db.query(`
      SELECT 
        m.id,
        m.conversation_id as "roomId",
        m.sender_id as "userId",
        p.full_name as username,
        m.content,
        m.created_at as timestamp
      FROM messages m
      LEFT JOIN profiles p ON p.id = m.sender_id
      WHERE m.conversation_id = $1
      ORDER BY m.created_at ASC
    `, [roomId]);
    
    // Join the Socket.io room
    socket.join(roomId);
    
    // Send room joined confirmation with message history
    socket.emit('joined_room', {
      success: true,
      data: {
        roomId: roomId,
        roomName: 'Item Chat', // Optional
        messages: messages.rows.map(msg => ({
          id: msg.id,
          roomId: msg.roomId,
          userId: msg.userId,
          username: msg.username || 'User',
          content: msg.content,
          timestamp: msg.timestamp,
        })),
        users: [], // Optional: list of users in room
      },
    });
  } catch (error) {
    console.error('Error joining room:', error);
    socket.emit('error', {
      success: false,
      error: 'Failed to join room',
    });
  }
});
```

### 2. Update `send_message` Handler

**Current behavior**: Messages are only broadcast, not saved to database

**New behavior**: Save message to database, then broadcast

```javascript
// Example implementation
socket.on('send_message', async (data) => {
  const { roomId, content, userId, username } = data;
  
  try {
    // roomId is the conversation_id
    // Get the conversation to find receiver_id
    const conversation = await db.query(`
      SELECT participant1_id, participant2_id
      FROM conversations
      WHERE id = $1
    `, [roomId]);
    
    if (conversation.rows.length === 0) {
      socket.emit('error', {
        success: false,
        error: 'Conversation not found',
      });
      return;
    }
    
    const { participant1_id, participant2_id } = conversation.rows[0];
    // Determine receiver (the other participant)
    const receiverId = userId === participant1_id ? participant2_id : participant1_id;
    
    // Insert message into database
    const result = await db.query(`
      INSERT INTO messages (
        conversation_id,
        sender_id,
        receiver_id,
        content
      ) VALUES ($1, $2, $3, $4)
      RETURNING id, created_at
    `, [roomId, userId, receiverId, content]);
    
    const newMessage = result.rows[0];
    
    // Broadcast message to all users in the room
    io.to(roomId).emit('message', {
      id: newMessage.id,
      roomId: roomId,
      userId: userId,
      username: username,
      content: content,
      timestamp: newMessage.created_at,
      type: 'text',
    });
    
    // Update conversation last_message_at (if not handled by trigger)
    await db.query(`
      UPDATE conversations
      SET last_message_at = NOW()
      WHERE id = $1
    `, [roomId]);
    
  } catch (error) {
    console.error('Error sending message:', error);
    socket.emit('error', {
      success: false,
      error: 'Failed to send message',
    });
  }
});
```

### 3. Update `create_room` Handler (if used)

If your backend creates rooms dynamically, update it to:
- Create a conversation in the database first
- Return the conversation.id as the room ID
- Link it to the item via `item_id`

```javascript
socket.on('create_room', async (data) => {
  const { name, description, isPrivate, itemId, userId } = data;
  
  try {
    // Create conversation in database
    const result = await db.query(`
      INSERT INTO conversations (item_id, participant1_id, participant2_id)
      VALUES ($1, $2, $2) -- Initially same user for both participants
      RETURNING id
    `, [itemId, userId]);
    
    const conversationId = result.rows[0].id;
    
    // Update item with chat_id
    await db.query(`
      UPDATE items
      SET chat_id = $1
      WHERE id = $2
    `, [conversationId, itemId]);
    
    socket.emit('room_created', {
      success: true,
      data: {
        room: {
          id: conversationId, // Return conversation ID as room ID
          name: name,
          description: description,
          isPrivate: isPrivate,
          userCount: 1,
        },
      },
    });
  } catch (error) {
    console.error('Error creating room:', error);
    socket.emit('error', {
      success: false,
      error: 'Failed to create room',
    });
  }
});
```

## CORS Configuration (CRITICAL)

**IMPORTANT**: Your backend server must be configured to allow CORS requests from your frontend origin(s).

### For Development (localhost)
Allow requests from `http://localhost:5173` (or your Vite dev server port)

### For Production
Allow requests from your production frontend URL (e.g., `https://your-frontend-domain.com`)

### Example CORS Configuration

#### Using Express.js with Socket.io:

```javascript
const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');

const app = express();
const httpServer = createServer(app);

// Configure CORS for Socket.io
const io = new Server(httpServer, {
  cors: {
    origin: [
      'http://localhost:5173',      // Vite dev server
      'http://localhost:3000',       // Alternative dev port
      'https://your-production-url.com' // Production URL
    ],
    methods: ['GET', 'POST'],
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization']
  },
  transports: ['polling', 'websocket'], // Support both polling and websocket
});

// Also configure CORS for Express (if needed)
app.use((req, res, next) => {
  const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    'https://your-production-url.com'
  ];
  
  const origin = req.headers.origin;
  if (allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  
  next();
});
```

#### Using Environment Variables:

```javascript
// .env file
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000,https://your-production-url.com

// In your server code
const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',') || [
  'http://localhost:5173'
];

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true,
  },
  transports: ['polling', 'websocket'],
});
```

### Common CORS Issues

1. **"Access-Control-Allow-Origin does not match"**: 
   - Make sure your frontend URL is in the `origin` array
   - Check for trailing slashes (e.g., `http://localhost:5173/` vs `http://localhost:5173`)

2. **"Credentials not allowed"**:
   - Set `credentials: true` in CORS config
   - Make sure frontend also sends credentials if needed

3. **Polling transport fails but WebSocket works**:
   - CORS must be configured for both HTTP (polling) and WebSocket connections
   - Socket.io handles both, but CORS applies to the initial HTTP handshake

### Testing CORS

After configuring CORS, test by:
1. Opening browser DevTools → Network tab
2. Look for the Socket.io polling request
3. Check response headers for `Access-Control-Allow-Origin`
4. Should see your frontend origin in the header

## Database Connection

Make sure your WebSocket server has access to the Supabase/PostgreSQL database:

```javascript
// Example using pg (node-postgres)
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL, // Supabase connection string
  ssl: {
    rejectUnauthorized: false, // Required for Supabase
  },
});
```

Or use Supabase client:

```javascript
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY // Use service role key for server-side operations
);
```

## Important Notes

1. **Room ID Format**: The room ID should now be a UUID (conversation.id) instead of `item-${itemId}`
2. **Message Persistence**: All messages are saved to the `messages` table
3. **History Loading**: When a user joins, load all messages for that conversation
4. **Receiver ID**: For item chats, determine the receiver based on conversation participants
5. **Error Handling**: Handle database errors gracefully and inform the client

## Testing Checklist

- [ ] User can join a room using conversation_id
- [ ] Message history loads when joining a room
- [ ] New messages are saved to database
- [ ] New messages are broadcast to all users in the room
- [ ] Multiple tabs/windows show the same messages
- [ ] Messages persist after page refresh
- [ ] Error handling works correctly

## Migration Path

1. Deploy database migration (add `chat_id` to items table)
2. Update frontend to use `chatId` instead of `item-${itemId}`
3. Update WebSocket backend to use `conversation_id` as room ID
4. Test thoroughly
5. For existing items without chat_id, they will fallback to `item-${itemId}` until chat is created

