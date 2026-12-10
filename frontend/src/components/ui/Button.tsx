import type { ButtonHTMLAttributes } from "react";
import styles from "./ui.module.css";

type Variant = "primary" | "secondary" | "ghost";

export function Button({
  variant = "secondary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const cls = [styles.button, variant === "primary" && styles.primary, variant === "ghost" && styles.ghost, className]
    .filter(Boolean)
    .join(" ");
  return <button type="button" className={cls} {...props} />;
}
