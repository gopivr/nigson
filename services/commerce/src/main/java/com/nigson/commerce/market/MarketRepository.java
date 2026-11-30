package com.nigson.commerce.market;
import java.util.*;
public interface MarketRepository {
 MarketValues.Market create(MarketValues.Create input,String actor);
 MarketValues.Market find(UUID id,boolean lock);
 MarketValues.Market book(UUID id,long expected,MarketValues.Book input,String actor);
 MarketValues.Market update(UUID id,long expected,MarketValues.Update input,String actor);
 void restriction(UUID product,UUID market,MarketValues.Eligibility input,String actor);
 List<MarketValues.PublicMarket> publicMarkets();
 /** Every market including disabled drafts, for staff configuration (API-247). */
 List<MarketValues.Market> staffMarkets();
}
