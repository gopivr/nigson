package com.nigson.experience.lead;

import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/** Local/test bounded rate limiter; never selected in deployed environments. */
public final class LocalLeadMocks {
    private LocalLeadMocks() {}
    public static final class RateLimit implements LeadService.RateLimiter {
        private record Window(long start,int count) {}
        private final int limit;private final Clock clock;private final ConcurrentHashMap<String,Window> windows=new ConcurrentHashMap<>();
        public RateLimit(int limit,Clock clock){if(limit<1||limit>1000)throw new IllegalArgumentException("LEAD_RATE_LIMIT_INVALID");this.limit=limit;this.clock=Objects.requireNonNull(clock);}
        @Override public boolean allow(String source){if(source==null||source.isBlank()||source.length()>256)return false;long minute=clock.instant().getEpochSecond()/60;if(windows.size()>8192)windows.entrySet().removeIf(e->e.getValue().start()<minute-1);if(windows.size()>8192&&!windows.containsKey(source))return false;var next=windows.compute(source,(k,old)->old==null||old.start()!=minute?new Window(minute,1):new Window(minute,old.count()+1));return next.count()<=limit;}
    }
}
