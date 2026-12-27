import dayjs from "dayjs";
import { AlertType, StopTimeRowWithRealtimeAndAlertType, StopTimeWithCalculatedFieldsType } from "./schemas.js";

export const getSecondsSinceMidnight = () => {
  const now = new Date();
  const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const oneHourAgo = seconds - 3600;
  return oneHourAgo >= 0 ? oneHourAgo : 0;
};

// Converts HH:mm or HH:mm:ss to seconds since midnight
export const timeToSeconds = (time: string): number => {
  const [hours, minutes, seconds = 0] = time.split(":").map(Number);
  return hours * 3600 + minutes * 60 + seconds;
};

export const getDateToday = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
};

// Checks if an alert is active at any moment on the given date (YYYYMMDD)
export const isAlertActiveOnDate = (alert: AlertType, date: string): boolean => {
  const day = dayjs(date, "YYYYMMDD");
  return alert.start <= day.endOf("day").unix() && alert.end >= day.startOf("day").unix();
};

export const compute = (stop: StopTimeRowWithRealtimeAndAlertType, date: string): StopTimeWithCalculatedFieldsType => {
  // Departure times can be past 24:00:00, these roll over to the next day
  const departure = dayjs(`${date} ${stop.departure_time}`, "YYYYMMDD HH:mm:ss").add(stop.realtime.delay, "second");
  return {
    ...stop,
    computed: {
      time: departure.format("HH:mm"),
      seconds: departure.diff(dayjs(), "second"),
      bus_number: stop.route_short_name || "",
      name: stop.stop_headsign || stop.trip_headsign || "",
      trip_name: stop.trip_long_name,
    },
  };
};
