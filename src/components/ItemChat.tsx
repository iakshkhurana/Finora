import { useState, useRef, useEffect } from "react";
import { MessageCircle, Send, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useWebSocket } from "@/hooks/useWebSocket";
import { format } from "date-fns";
import { motion, AnimatePresence } from "framer-motion";
import { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

interface ItemChatProps {
  itemId: string;
  itemTitle: string;
  chatId: string | null; // NEW: conversation/chat ID from database
  user: User | null;
  isOpen: boolean;
  onClose: () => void;
}

export const ItemChat = ({ itemId, itemTitle, chatId, user, isOpen, onClose }: ItemChatProps) => {
  const [message, setMessage] = useState("");
  const [userName, setUserName] = useState("Anonymous");
  const [isLoadingUser, setIsLoadingUser] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Fetch user profile to get display name
  useEffect(() => {
    const fetchUserProfile = async () => {
      if (!user) {
        setIsLoadingUser(false);
        return;
      }

      try {
        // Try to get profile from profiles table
        const { data: profile, error } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", user.id)
          .single();

        if (!error && profile) {
          setUserName(profile.full_name || user.email?.split("@")[0] || "User");
        } else {
          // Fallback to email or metadata
          setUserName(
            user.user_metadata?.full_name ||
            user.user_metadata?.name ||
            user.email?.split("@")[0] ||
            "User"
          );
        }
      } catch (error) {
        console.error("Error fetching user profile:", error);
        setUserName(
          user.user_metadata?.full_name ||
          user.user_metadata?.name ||
          user.email?.split("@")[0] ||
          "User"
        );
      } finally {
        setIsLoadingUser(false);
      }
    };

    fetchUserProfile();
  }, [user]);

  // Use WebSocket hook with chatId as room (unique conversation ID from database)
  // If chatId is not available yet, fallback to item-${itemId} temporarily
  const { isConnected, messages, sendMessage, connectionError, connect } = useWebSocket({
    room: chatId || `item-${itemId}`, // Use chatId if available, otherwise fallback
    userId: user?.id || "anonymous",
    userName: userName,
    onMessage: () => {
      // Auto-scroll when new message arrives
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 100);
    },
    onError: (error) => {
      // Error is already handled and displayed via connectionError state
      // Just log for debugging
      console.log('Socket connection error event:', error);
    },
  });

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Focus input when chat opens
  useEffect(() => {
    if (isOpen && !isLoadingUser) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen, isLoadingUser]);

  const handleSendMessage = () => {
    if (!message.trim() || !isConnected || !user) return;

    const sent = sendMessage(message.trim());
    if (sent) {
      setMessage("");
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (!user) {
    return null;
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          className="fixed bottom-24 right-5 z-40 w-[85vw] sm:w-[400px] h-[500px] sm:h-[500px] max-h-[70vh]"
        >
          <Card className="flex flex-col h-full bg-card/95 backdrop-blur-xl border-border/50 shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between p-3 border-b border-border/50 bg-gradient-to-r from-primary/5 to-transparent">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-shrink-0">
                  <div className="absolute inset-0 bg-primary/20 rounded-full blur-lg animate-pulse" />
                  <div className="relative bg-primary/10 p-1.5 rounded-full">
                    <MessageCircle className="h-4 w-4 text-primary" />
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold text-sm text-foreground truncate">Chat: {itemTitle}</h3>
                  <div className="flex items-center gap-2">
                    <p className="text-xs text-muted-foreground truncate">
                      {isConnected ? (
                        <span className="flex items-center gap-1">
                          <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                          Connected
                        </span>
                      ) : (
                        <span className="flex items-center gap-1">
                          <span className="w-2 h-2 bg-gray-400 rounded-full" />
                          Connecting...
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={onClose}
                className="h-7 w-7 flex-shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-gradient-to-b from-background to-muted/20">
              {connectionError && (
                <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-3 mb-3">
                  <p className="text-xs text-destructive font-medium">{connectionError}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    The chat server may be temporarily unavailable. If using Render.com free tier, the service may be spinning up (takes 30-60 seconds).
                  </p>
                  <Button
                    onClick={() => {
                      console.log('Manual retry - reconnecting...');
                      connect();
                    }}
                    variant="outline"
                    size="sm"
                    className="mt-2 text-xs"
                  >
                    Retry Connection
                  </Button>
                </div>
              )}
              {isLoadingUser ? (
                <div className="flex items-center justify-center h-full">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : messages.length === 0 && !connectionError ? (
                <div className="flex items-center justify-center h-full text-center">
                  <div className="text-muted-foreground">
                    <MessageCircle className="h-12 w-12 mx-auto mb-2 opacity-50" />
                    <p className="text-sm">No messages yet. Start the conversation!</p>
                  </div>
                </div>
              ) : (
                <AnimatePresence>
                  {messages.map((msg, idx) => {
                    const isOwnMessage = msg.userId === user.id;
                    return (
                      <motion.div
                        key={msg.id || idx}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: idx * 0.05 }}
                        className={cn(
                          "flex gap-2",
                          isOwnMessage ? "justify-end" : "justify-start"
                        )}
                      >
                        {!isOwnMessage && (
                          <div className="flex-shrink-0 w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center">
                            <MessageCircle className="h-3.5 w-3.5 text-primary" />
                          </div>
                        )}
                        <div
                          className={cn(
                            "max-w-[80%] rounded-xl px-3 py-2",
                            isOwnMessage
                              ? "bg-primary text-primary-foreground rounded-br-sm"
                              : "bg-muted text-foreground rounded-bl-sm"
                          )}
                        >
                          {!isOwnMessage && (
                            <p className="text-[10px] font-semibold mb-1 opacity-80">{msg.user}</p>
                          )}
                          <p className="text-xs leading-relaxed whitespace-pre-wrap">{msg.message}</p>
                          <span className="text-[10px] opacity-70 mt-1 block">
                            {format(new Date(msg.timestamp), "h:mm a")}
                          </span>
                        </div>
                        {isOwnMessage && (
                          <div className="flex-shrink-0 w-7 h-7 rounded-full bg-primary/20 flex items-center justify-center">
                            <MessageCircle className="h-3.5 w-3.5 text-primary" />
                          </div>
                        )}
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <div className="p-3 border-t border-border/50 bg-background/50 backdrop-blur-sm">
              <div className="flex gap-2">
                <Input
                  ref={inputRef}
                  placeholder={isConnected ? "Type your message..." : "Connecting..."}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyPress={handleKeyPress}
                  disabled={!isConnected || isLoadingUser}
                  className="flex-1 h-9 text-sm bg-background border-border/50 focus:border-primary/50"
                />
                <Button
                  onClick={handleSendMessage}
                  disabled={!message.trim() || !isConnected || isLoadingUser}
                  size="icon"
                  className="h-9 w-9 bg-primary hover:bg-primary/90"
                >
                  {isConnected ? (
                    <Send className="h-3.5 w-3.5" />
                  ) : (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                </Button>
              </div>
            </div>
          </Card>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

