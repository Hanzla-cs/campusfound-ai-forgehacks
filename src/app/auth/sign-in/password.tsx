"use client";
import { useState } from "react";
import { Icon } from "@/features/ui/parts";

/** A password box that can show what was typed, to catch a typo before sending it. */
export function PasswordField() {
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor="password">Password</label>
      <div className="with-icon">
        <Icon name="lock" size={20} />
        <input id="password" name="password" required type={shown ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" spellCheck={false} placeholder="Enter your password" className="input" />
        <button type="button" aria-controls="password" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}><Icon name={shown ? "eyeOff" : "eye"} size={22} /></button>
      </div>
    </div>
  );
}
