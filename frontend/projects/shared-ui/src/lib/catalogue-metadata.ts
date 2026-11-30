/**
 * Catalogue metadata the admin product editor writes against: SKUs use unit `unit`
 * (whole numbers) and products use division ELECTRONICS with these specification
 * fields. Activated once per environment through API-135 (Catalogue setup card).
 */
export const CATALOGUE_DIVISION='ELECTRONICS';
export const CATALOGUE_METADATA={
 schemaVersion:1,
 units:[{code:'unit',scales:[0]},{code:'PIECE',scales:[0]}],
 divisions:[{code:CATALOGUE_DIVISION,attributes:[
  {key:'display',type:'TEXT',unit:null,maximumLength:1000},
  {key:'battery_life',type:'TEXT',unit:null,maximumLength:1000},
  {key:'wireless_standard',type:'TEXT',unit:null,maximumLength:1000},
  {key:'ports',type:'TEXT',unit:null,maximumLength:1000},
  {key:'accessory',type:'TEXT',unit:null,maximumLength:1000},
  {key:'sensitivity',type:'TEXT',unit:null,maximumLength:1000},
  {key:'outlets',type:'TEXT',unit:null,maximumLength:1000},
  {key:'battery',type:'TEXT',unit:null,maximumLength:1000},
  {key:'storage',type:'TEXT',unit:null,maximumLength:1000},
  {key:'capacity',type:'TEXT',unit:null,maximumLength:1000},
  {key:'refresh_rate',type:'TEXT',unit:null,maximumLength:1000},
  {key:'camera',type:'TEXT',unit:null,maximumLength:1000},
  {key:'memory',type:'TEXT',unit:null,maximumLength:1000},
  {key:'cable_length',type:'TEXT',unit:null,maximumLength:1000},
  {key:'connectivity',type:'TEXT',unit:null,maximumLength:1000},
  {key:'processor',type:'TEXT',unit:null,maximumLength:1000},
  {key:'connection',type:'TEXT',unit:null,maximumLength:1000},
  {key:'switches',type:'TEXT',unit:null,maximumLength:1000},
  {key:'resolution',type:'TEXT',unit:null,maximumLength:1000},
  {key:'output',type:'TEXT',unit:null,maximumLength:1000},
  {key:'speed',type:'TEXT',unit:null,maximumLength:1000},
  {key:'warranty',type:'TEXT',unit:null,maximumLength:1000},
  {key:'connectors',type:'TEXT',unit:null,maximumLength:1000},
  {key:'power_rating',type:'TEXT',unit:null,maximumLength:1000},
  {key:'compatibility',type:'TEXT',unit:null,maximumLength:1000},
  {key:'build_material',type:'TEXT',unit:null,maximumLength:1000},
  {key:'certification',type:'TEXT',unit:null,maximumLength:1000},
  {key:'importer',type:'TEXT',unit:null,maximumLength:1000},
  {key:'packaging',type:'TEXT_ARRAY',unit:null,maximumLength:1000},
  {key:'carton_specs',type:'TEXT_ARRAY',unit:null,maximumLength:1000},
  {key:'warehouse_status',type:'TEXT',unit:null,maximumLength:1000},
  {key:'dispatch_turnaround',type:'TEXT',unit:null,maximumLength:1000},
  {key:'nationwide_shipping',type:'TEXT',unit:null,maximumLength:1000},
  {key:'min_wholesale_order',type:'TEXT',unit:null,maximumLength:1000},
  {key:'features',type:'TEXT_ARRAY',unit:null,maximumLength:1000},
  {key:'overview',type:'TEXT',unit:null,maximumLength:1000},
  {key:'highlights',type:'TEXT_ARRAY',unit:null,maximumLength:1000},
  {key:'price_subtitle',type:'TEXT',unit:null,maximumLength:1000},
  {key:'starting_price',type:'TEXT',unit:null,maximumLength:50},
  {key:'wholesale_rate',type:'TEXT',unit:null,maximumLength:50},
  {key:'distributor_rate',type:'TEXT',unit:null,maximumLength:50}
 ]}]
} as const;
