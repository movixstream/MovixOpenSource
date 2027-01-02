import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps
    extends React.TextareaHTMLAttributes<HTMLTextAreaElement> { }

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
    ({ className, ...props }, ref) => {
        return (
            <textarea
                // 16 px au téléphone : en dessous, Safari sur iPhone zoome dans le champ.
                className={cn(
                    "flex min-h-[80px] w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-base text-white md:text-sm placeholder:text-white/50",
                    "hover:bg-white/[0.07] focus:bg-white/10",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
                    "disabled:cursor-not-allowed disabled:opacity-50",
                    "transition-all duration-200 resize-none",
                    className
                )}
                ref={ref}
                {...props}
            />
        );
    }
);
Textarea.displayName = "Textarea";

export { Textarea };
