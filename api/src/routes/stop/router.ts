import { StopTimeRowType, StopByNameQueryType, StopByNameParamsType, Schema, StopTimeRowWithRealtimeAndAlertType, StopTimeType } from "./schemas.js";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import { FastifyInstance } from "fastify";
import { compute, getDateToday, getSecondsSinceMidnight, isAlertActiveOnDate, timeToSeconds } from "./helpers.js";
import { getAlertsForStops } from "./realtime.js";
import { getTripUpdates, getAlerts } from "./realtime.js";
import { rewriteStopName } from "../../misc/stop_rewrites.js";
dayjs.extend(customParseFormat);

export const stopRoute = async (fastify: FastifyInstance) => {
  fastify.get<{ Params: StopByNameParamsType; Querystring: StopByNameQueryType }>(
    "/:name",
    {
      schema: Schema,
    },
    async (request) => {
      const { name } = request.params;
      const namesRewritten = rewriteStopName(name);
      const { date, time, filternumbers, limit } = request.query;

      request.log.info(
        `[STOP QUERY] name: ${name}, date: ${date}, time: ${time}, filternumbers: ${filternumbers}, limit: ${limit}, visitor: ${request.headers["x-hashed-ip"]}, home_assistant: ${request.headers["x-is-home-assistant"]}`,
      );

      const result = await getStopsByName(namesRewritten, date, time, filternumbers, limit, fastify);
      return { result };
    },
  );
};

const getStopsByName = async (
  stopNames: string[],
  date: string | undefined,
  time: string | undefined,
  filternumbers: string | undefined,
  limit: number | undefined,
  fastify: FastifyInstance,
): Promise<StopTimeType> => {
  // Date
  const today = getDateToday();
  const departureDate = date || today;
  const isToday = departureDate === today;

  // Earliest departure to load. With a time, start an hour earlier to include delayed departures
  const fromSeconds = time ? timeToSeconds(time) : 0;
  let minSeconds = 0;
  if (time) minSeconds = Math.max(fromSeconds - 3600, 0);
  else if (!date) minSeconds = getSecondsSinceMidnight();

  const numbersFilter = filternumbers ? filternumbers.split(",") : [];

  // Query database
  let rows = await getStopsFromDB(stopNames, date, minSeconds, fastify);

  // Filter
  if (numbersFilter.length > 0) {
    rows = rows.filter((row) => row.route_short_name && numbersFilter.includes(row.route_short_name));
  }

  const stopIds = [...new Set(rows.map((row) => row.stop_id))];
  let stopAlerts = await getAlertsForStops(stopIds, fastify);

  // Get updates, these are only available for today
  const tripUpdates = isToday ? await getTripUpdates(rows, fastify) : rows.map(() => ({ cancelled: false, delay: 0 }));

  // Get alerts for each row
  let alerts = await getAlerts(rows, fastify);

  // Stored alerts are the ones active today, keep only those still active on the requested date
  if (!isToday) {
    stopAlerts = stopAlerts.filter((alert) => isAlertActiveOnDate(alert, departureDate));
    alerts = alerts.map((rowAlerts) => rowAlerts.filter((alert) => isAlertActiveOnDate(alert, departureDate)));
  }

  // Compute
  const stopTimesWithRealtimeAndAlerts: StopTimeRowWithRealtimeAndAlertType[] = rows.map((row, index) => {
    return {
      ...row,
      realtime: tripUpdates[index],
      alerts: alerts[index],
    };
  });

  let computedStopTimes = stopTimesWithRealtimeAndAlerts.map((stop) => compute(stop, departureDate));

  // With a time param, filter out departures before that time. Without date and time, filter out past departures
  if (time) {
    computedStopTimes = computedStopTimes.filter((stop) => timeToSeconds(stop.departure_time) + stop.realtime.delay >= fromSeconds);
  } else if (!date) {
    computedStopTimes = computedStopTimes.filter((stop) => stop.computed.seconds >= 0);
  }

  // Sort by seconds until departure
  computedStopTimes.sort((a, b) => a.computed.seconds - b.computed.seconds);

  // Limit to 20 departures
  computedStopTimes = computedStopTimes.slice(0, limit ?? 20);

  return { stop_alerts: stopAlerts, stop_times: computedStopTimes };
};

const getStopsFromDB = async (
  stopNames: string[],
  date: string | undefined,
  minSeconds: number,
  fastify: FastifyInstance,
): Promise<StopTimeRowType[]> => {
  const rows: StopTimeRowType[] = [];

  for (const stopName of stopNames) {
    const result = date
      ? await fastify.pg.query("SELECT * FROM get_departures_by_stopname_and_date($1, $2, $3)", [stopName, date, minSeconds])
      : await fastify.pg.query("SELECT * FROM get_departures_by_stopname($1, $2)", [stopName, minSeconds]);
    const stopRows = result.rows as StopTimeRowType[];
    rows.push(...stopRows);
  }
  return rows;
};
