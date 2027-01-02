import * as React from "react";
import { buttonClass, type ButtonLook } from "./buttonClass";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, ButtonLook {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    ({ className, variant, size, ...props }, ref) => (
        <button className={buttonClass({ variant, size }, className)} ref={ref} {...props} />
    )
);
Button.displayName = "Button";

export { Button };
