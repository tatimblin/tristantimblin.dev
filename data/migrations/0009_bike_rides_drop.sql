-- bike_rides was never written: the ride-history query is still unknown, so
-- the table and its `longest` tool were placeholders. Add them back when
-- single rides are collected.
DROP INDEX IF EXISTS bike_rides_started;
DROP TABLE IF EXISTS bike_rides;
