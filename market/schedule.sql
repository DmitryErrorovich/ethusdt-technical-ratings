-- Run only after an authenticated warm-up and replay check.
-- One minute after each UTC quarter. A later successful run catches up gaps.
select cron.schedule('ethusdt-structure-v1', '1,16,31,46 * * * *',
                     'select market_intelligence.tick()');
