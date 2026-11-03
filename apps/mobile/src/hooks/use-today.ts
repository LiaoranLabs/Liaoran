import { addDays, startOfDay } from "@liaoran/shared";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

export function useToday() {
  const [today, setToday] = useState(() => startOfDay(new Date()));

  useEffect(() => {
    const updateToday = () =>
      setToday((current) => {
        const next = startOfDay(new Date());
        return next.getTime() === current.getTime() ? current : next;
      });
    const timer = setTimeout(
      updateToday,
      addDays(today, 1).getTime() - Date.now(),
    );
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") updateToday();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [today]);

  return today;
}
