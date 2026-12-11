package com.nigson.commerce.catalogue;

import java.util.*;

public interface CatalogueQueryRepository {
    /** newWithinDays: only products created in the last N days (1..365); inStock: only products with available stock. */
    record Search(String market,String q,UUID category,UUID brand,String productType,int page,int size,String sort,Integer newWithinDays,boolean inStock){
        public Search(String market,String q,UUID category,UUID brand,String productType,int page,int size,String sort){this(market,q,category,brand,productType,page,size,sort,null,false);}
    }
    CatalogueValues.Page<CatalogueValues.Summary> search(Search search);
    CatalogueValues.Product product(UUID id,String market);
    List<CatalogueValues.PublicCategory> categories(String market);
    List<CatalogueValues.PublicBrand> brands();
    CatalogueValues.ProductAdmin staffProduct(UUID id);
    CatalogueValues.SkuDetail staffSku(UUID id);
    CatalogueValues.Page<CatalogueValues.ProductAdmin> staff(String q,String status,int page,int size,String sort);
}
