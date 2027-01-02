import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

interface FloatingReactionProps {
    id: string;
    emoji: string;
    nickname: string;
    onComplete: (id: string) => void;
}

/**
 * A single floating emoji reaction that animates upward in a zigzag pattern
 */
const FloatingReaction: React.FC<FloatingReactionProps> = ({ id, emoji, nickname, onComplete }) => {
    const [startX] = useState(() => Math.random() * 100); // Random start position 0-100%

    useEffect(() => {
        // Remove after animation completes (3 seconds)
        const timer = setTimeout(() => onComplete(id), 3000);
        return () => clearTimeout(timer);
    }, [id, onComplete]);

    return (
        <motion.div
            initial={{
                opacity: 1,
                y: 0,
                x: 0,
                scale: 0.5
            }}
            animate={{
                opacity: [1, 1, 0],
                y: -400,
                x: [0, 30, -20, 25, -15, 10, 0], // Zigzag pattern
                scale: [0.5, 1.2, 1, 0.9]
            }}
            transition={{
                duration: 3,
                ease: "easeOut",
                x: {
                    duration: 3,
                    ease: "easeInOut"
                }
            }}
            style={{
                position: 'absolute',
                right: `${10 + startX * 0.3}%`,
                bottom: '10%',
                pointerEvents: 'none',
                zIndex: 100
            }}
            className="flex flex-col items-center select-none drop-shadow-lg"
        >
            <span className="text-4xl">{emoji}</span>
            <span className="mt-1 max-w-[8rem] truncate rounded-full bg-black/70 px-2 py-0.5 text-xs font-medium text-white">{nickname}</span>
        </motion.div>
    );
};

interface FloatingReactionsContainerProps {
    reactions: Array<{ id: string; emoji: string; nickname: string }>;
    onReactionComplete: (id: string) => void;
}

/**
 * Container component that manages multiple floating reactions
 */
export const FloatingReactionsContainer: React.FC<FloatingReactionsContainerProps> = ({
    reactions,
    onReactionComplete
}) => {
    return (
        <div className="fixed inset-0 overflow-hidden pointer-events-none" style={{ zIndex: 9999 }}>
            <AnimatePresence>
                {reactions.map((reaction) => (
                    <FloatingReaction
                        key={reaction.id}
                        id={reaction.id}
                        emoji={reaction.emoji}
                        nickname={reaction.nickname}
                        onComplete={onReactionComplete}
                    />
                ))}
            </AnimatePresence>
        </div>
    );
};

/** Mêmes réactions que sur les télés. */
export const REACTION_EMOJIS = ['😂', '❤️', '🔥', '👏', '😍', '🥳'];

export default FloatingReaction;
