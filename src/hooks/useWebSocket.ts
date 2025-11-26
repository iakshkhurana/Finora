import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';

interface Message {
  id?: string;
  room: string;
  user: string;
  userId: string;
  message: string;
  timestamp: string;
}

interface UseWebSocketOptions {
  room: string;
  userId: string;
  userName: string;
  onMessage?: (message: Message) => void;
  onError?: (error: Event) => void;
  onConnect?: () => void;
  onDisconnect?: () => void;
}

// Socket.io URL configuration
// For Render.com: If your backend URL is https://ws-chat-backend-uvjv.onrender.com
// Socket.io will use HTTP long-polling (polling transport) over HTTPS
// Use the base URL without any path - Socket.io handles its own path
const SOCKET_BASE_URL = import.meta.env.VITE_WEBSOCKET_URL || 'https://ws-chat-backend-uvjv.onrender.com';

export const useWebSocket = ({
  room,
  userId,
  userName,
  onMessage,
  onError,
  onConnect,
  onDisconnect,
}: UseWebSocketOptions) => {
  const [isConnected, setIsConnected] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const socketRef = useRef<Socket | null>(null);
  const reconnectAttempts = useRef(0);
  const maxReconnectAttempts = 5;
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const isMountedRef = useRef(true); // Track if component is still mounted
  const isCreatingRoomRef = useRef(false); // Track if we're creating a room
  const actualRoomIdRef = useRef<string | null>(null); // Track the actual room ID we joined (backend may return different ID)

  const connect = useCallback(() => {
    // Don't connect if component is unmounting
    if (!isMountedRef.current) {
      return;
    }

    try {
      // Disconnect existing socket if any
      if (socketRef.current?.connected) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }

      // Log connection details for debugging
      console.log('=== Socket.io Connection Debug ===');
      console.log('Base URL:', SOCKET_BASE_URL);
      console.log('Transport: polling (HTTP long-polling over HTTPS)');
      console.log('Room:', room);
      console.log('User ID:', userId);
      console.log('User Name:', userName);
      console.log('================================');

      // Create Socket.io connection
      // Use polling transport (HTTP long-polling) since backend uses https:// not wss://
      // Socket.io will use HTTPS for polling transport
      const socket = io(SOCKET_BASE_URL, {
        transports: ['polling', 'websocket'], // Try polling first, fallback to websocket if available
        autoConnect: true,
        reconnection: true,
        reconnectionAttempts: maxReconnectAttempts,
        reconnectionDelay: 500, // Faster reconnection
        reconnectionDelayMax: 3000, // Max 3 seconds
        timeout: 10000, // 10 second connection timeout (polling can be slower)
        forceNew: false, // Reuse existing connection if available
      });

      // Log transport upgrade (if any)
      socket.io.on('upgrade', () => {
        console.log('Socket.io transport upgraded to:', socket.io.engine.transport.name);
      });

      // Connection successful
      socket.on('connect', () => {
        if (!isMountedRef.current) {
          socket.disconnect();
          return;
        }

        console.log('Socket.io connected successfully');
        console.log('Socket ID:', socket.id);
        console.log('Transport:', socket.io.engine.transport.name);
        setIsConnected(true);
        setConnectionError(null);
        reconnectAttempts.current = 0;
        actualRoomIdRef.current = null; // Reset room ID on new connection
        
        // Join the chat system immediately (no delay)
        socket.emit('join_chat', {
          username: userName,
          userId: userId,
        });
        
        onConnect?.();
      });

      // Joined chat successfully - now join the room
      socket.on('joined_chat', (data: { success: boolean; data?: { userId: string; username: string } }) => {
        if (!isMountedRef.current || !data.success) return;

        console.log('Joined chat successfully:', data);
        
        // Reset room creation flag and room ID
        isCreatingRoomRef.current = false;
        actualRoomIdRef.current = null;
        
        // Try to join the room immediately (don't wait)
        console.log('Attempting to join room:', room);
        socket.emit('join_room', {
          roomId: room,
          username: userName,
          userId: userId,
        });
      });

      // Room created successfully - now join it
      socket.on('room_created', (data: {
        success: boolean;
        data?: {
          room: {
            id: string;
            name: string;
            description?: string;
            isPrivate: boolean;
            userCount: number;
          };
        };
      }) => {
        if (!isMountedRef.current || !data.success) return;

        console.log('Room created successfully:', data.data?.room);
        isCreatingRoomRef.current = false;
        
        // CRITICAL: Use the room ID returned by backend (it may be different from what we requested)
        const roomIdToJoin = data.data?.room.id || room;
        console.log('Joining created room with ID:', roomIdToJoin);
        
        // Join immediately
        socket.emit('join_room', {
          roomId: roomIdToJoin,
          username: userName,
          userId: userId,
        });
      });

      // Joined room successfully - receive message history
      socket.on('joined_room', (data: {
        success: boolean;
        data?: {
          roomId: string;
          roomName: string;
          messages?: Array<{
            id: string;
            roomId: string;
            userId: string;
            username: string;
            content: string;
            timestamp: string;
          }>;
          users?: Array<{ id: string; username: string; isOnline: boolean }>;
        };
      }) => {
        if (!isMountedRef.current || !data.success || !data.data) return;

        // CRITICAL: Store the actual room ID from backend (may be different from requested)
        actualRoomIdRef.current = data.data.roomId;
        console.log('Joined room successfully. Actual room ID:', data.data.roomId);
        isCreatingRoomRef.current = false; // Reset flag on successful join
        setConnectionError(null); // Clear any previous errors
        
        // Load message history if available
        if (data.data.messages && Array.isArray(data.data.messages)) {
          const historyMessages: Message[] = data.data.messages.map((msg) => ({
            id: msg.id,
            room: msg.roomId,
            user: msg.username,
            userId: msg.userId,
            message: msg.content,
            timestamp: msg.timestamp,
          }));
          setMessages(historyMessages);
        } else {
          // No messages yet - start with empty array
          setMessages([]);
        }
      });

      // Receive new messages
      socket.on('message', (data: {
        id: string;
        roomId: string;
        userId: string;
        username: string;
        content: string;
        timestamp: string;
        type?: string;
      }) => {
        if (!isMountedRef.current) return;

        // Only process text messages (ignore typing indicators, etc.)
        if (data.type && data.type !== 'text') {
          return;
        }

        const message: Message = {
          id: data.id,
          room: data.roomId,
          user: data.username,
          userId: data.userId,
          message: data.content,
          timestamp: data.timestamp,
        };

        setMessages((prev) => [...prev, message]);
        onMessage?.(message);
      });

      // Handle errors from server
      socket.on('error', (error: { success: boolean; error: string }) => {
        console.error('Socket.io server error:', error);
        
        if (!isMountedRef.current) return;

        const errorMessage = error.error || 'Server error occurred';
        
        // If room not found AND we haven't already joined a room, try to create it
        if (errorMessage.toLowerCase().includes('room not found') && !isCreatingRoomRef.current && !actualRoomIdRef.current) {
          console.log('Room not found, attempting to create room:', room);
          isCreatingRoomRef.current = true;
          setConnectionError('Room not found. Creating room...');
          
          // Create the room - use the room ID as the name to ensure we can join with the same ID
          const roomName = room; // Use the exact room ID as the name
          const roomDescription = room.startsWith('item-') 
            ? `Chat room for item ${room.replace('item-', '')}`
            : `Chat room: ${room}`;
          
          console.log('Creating room with name/ID:', roomName);
          socket.emit('create_room', {
            name: roomName,
            description: roomDescription,
            isPrivate: false,
          });
        } else if (!errorMessage.toLowerCase().includes('room not found')) {
          // Other errors - show to user
          setConnectionError(errorMessage);
        }
        // If we already have a room ID, ignore "room not found" errors (might be from old requests)
        
        onError?.(new Event('error'));
      });

      // Connection error
      socket.on('connect_error', (error: Error) => {
        console.error('Socket.io connection error:', error);
        if (isMountedRef.current) {
          setIsConnected(false);
          // Provide more helpful error messages
          let errorMsg = `Connection failed: ${error.message}`;
          if (error.message.includes('timeout') || error.message.includes('xhr poll error')) {
            errorMsg = 'Connection timeout. The server may be down or starting up. If using Render.com free tier, it may take 30-60 seconds to spin up.';
          } else if (error.message.includes('CORS') || error.message.includes('cross-origin') || error.message.includes('Access-Control-Allow-Origin')) {
            errorMsg = 'CORS Error: Backend server is not allowing requests from this origin. Please configure CORS on the backend to allow your frontend URL (e.g., http://localhost:5173 for development).';
          } else if (error.message.includes('Network') || error.message.includes('Failed to fetch')) {
            errorMsg = 'Network error. Please check your internet connection and ensure the backend server is running.';
          }
          setConnectionError(errorMsg);
        }
        onError?.(new Event('error'));
      });

      // Disconnected
      socket.on('disconnect', (reason: string) => {
        console.log('Socket.io disconnected:', reason);
        if (!isMountedRef.current) {
          return;
        }

        setIsConnected(false);

        // Handle different disconnect reasons
        if (reason === 'io server disconnect') {
          // Server disconnected the client
          setConnectionError('Server disconnected. Please try reconnecting.');
        } else if (reason === 'io client disconnect') {
          // Client disconnected (normal)
          setConnectionError(null);
        } else {
          // Connection lost
          setConnectionError('Connection lost. Attempting to reconnect...');
        }

        onDisconnect?.();
      });

      // Reconnection attempt
      socket.io.on('reconnect_attempt', (attemptNumber: number) => {
        console.log(`Reconnection attempt ${attemptNumber}`);
        reconnectAttempts.current = attemptNumber;
      });

      // Reconnection failed
      socket.io.on('reconnect_failed', () => {
        console.error('Max reconnection attempts reached');
        if (isMountedRef.current) {
          setConnectionError('Unable to connect after multiple attempts. The server may be down. Please try again later.');
        }
      });

      socketRef.current = socket;
    } catch (error) {
      console.error('Error creating Socket.io connection:', error);
      setIsConnected(false);
      if (isMountedRef.current) {
        setConnectionError('Failed to initialize connection. Please check your network.');
      }
    }
  }, [room, userId, userName, onMessage, onError, onConnect, onDisconnect]);

  const sendMessage = useCallback((message: string) => {
    if (!socketRef.current?.connected || !message.trim()) {
      return false;
    }

    // CRITICAL: Use the actual room ID we joined, not the requested one
    const roomIdToUse = actualRoomIdRef.current || room;
    
    if (!roomIdToUse) {
      console.error('Cannot send message: No room ID available');
      return false;
    }

    console.log('Sending message to room:', roomIdToUse);
    
    // Send message using Socket.io emit
    socketRef.current.emit('send_message', {
      roomId: roomIdToUse,
      content: message.trim(),
      userId: userId,
      username: userName,
    });
    return true;
  }, [room, userId, userName]);

  const disconnect = useCallback(() => {
    // Mark component as unmounting to prevent reconnections
    isMountedRef.current = false;

    // Disconnect socket
    if (socketRef.current) {
      // Leave room before disconnecting
      if (socketRef.current.connected) {
        socketRef.current.emit('leave_room', {
          roomId: room,
        });
      }
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    setIsConnected(false);
  }, [room]);

  useEffect(() => {
    // Mark component as mounted
    isMountedRef.current = true;

    // Reset reconnection attempts when room/user changes
    reconnectAttempts.current = 0;

    let connectTimeoutId: NodeJS.Timeout | null = null;
    let loadHandler: (() => void) | null = null;

    // Connect immediately (no delay for faster connection)
    const connectWhenReady = () => {
      // Check if page is already loaded
      if (document.readyState === 'complete' || document.readyState === 'interactive') {
        // Connect immediately - no delay for speed
        if (isMountedRef.current) {
          connect();
        }
      } else {
        // Wait for page load event but connect immediately when ready
        loadHandler = () => {
          if (isMountedRef.current) {
            connect();
          }
        };

        window.addEventListener('load', loadHandler, { once: true });
      }
    };

    connectWhenReady();

    return () => {
      // Clear connection timeout
      if (connectTimeoutId) {
        clearTimeout(connectTimeoutId);
      }

      // Remove load event listener
      if (loadHandler) {
        window.removeEventListener('load', loadHandler);
      }

      // Disconnect socket
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, userId, userName]); // Only depend on these, not connect/disconnect

  return {
    isConnected,
    messages,
    sendMessage,
    disconnect,
    connect,
    connectionError,
  };
};
