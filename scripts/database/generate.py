#!/usr/bin/env python3
"""Render reviewed, checked-in migration artifacts from the authoritative catalog.

Generation never connects to a database and never writes an applied bootstrap.
Use --check after review; deployed DDL is read from versioned SQL, not Markdown.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re

from catalog import ROOT, catalog

OWNERS = ('commerce', 'experience', 'integration', 'ai')
ADDITIVE_TABLES = {
    'commerce.return_request': ('038-bp1-customer-returns', 'commerce-20261122-customer-returns', 'nigson', 'ADR-034: customer delivered-product returns and reviewed receipt/refund linkage.'),
    'commerce.order_cancellation': ('036-bp1-order-cancellation', 'commerce-20261122-order-cancellation', 'nigson', 'ADR-033: durable order cancellation and refund linkage.'),
    'commerce.affiliate_bank_detail': ('052-bp3-affiliate-bank', 'commerce-20261120-affiliate-bank', 'nigson-commerce', 'ADR-031: encrypted reviewed affiliate bank revisions.'),
    'commerce.affiliate_payout': ('053-bp3-affiliate-payout', 'commerce-20261120-affiliate-payout', 'nigson-commerce', 'ADR-031: reserved monthly manual affiliate payouts, no automated transfer.'),
    'commerce.affiliate_commission_entry': ('051-bp3-affiliate-commission', 'commerce-20261120-affiliate-commission', 'nigson-commerce', 'ADR-031: immutable verified retail affiliate earnings and refund reversals.'),
    'commerce.affiliate_link': ('049-bp3-affiliate-link', 'commerce-20261120-affiliate-link', 'nigson-commerce', 'ADR-031: approved affiliate product links.'),
    'commerce.affiliate_visit': ('050-bp3-affiliate-visit', 'commerce-20261120-affiliate-visit', 'nigson-commerce', 'ADR-031: seven-day same-browser affiliate visits; order snapshots are immutable.'),
    'commerce.standard_sku_price': ('047-bp3-standard-sku-price', 'commerce-20261119-standard-sku-price', 'nigson-commerce', 'ADR-030: explicit standard per-SKU partner prices; preserve legacy books.'),
    'experience.file_transfer': ('025-bp1-file-transfer', 'experience-20261019-files-001', 'nigson-files', 'EXP-FILES-001: Experience-owned pinned file scan/promotion intent; existing migrations preserved.'),
    'experience.lead_rate_limit': ('026-bp1-lead-rate-limit', 'experience-20261111-lead-rate-limit', 'nigson-platform', 'Public lead rate limiting stores only a keyed source hash; prior migrations preserved.'),
    'integration.notification_dispatch': ('024-bp1-notification-dispatch', 'integration-20261017-msg-001', 'nigson-messaging', 'ADR-018: additive owned immutable notification dispatch identity; prior migrations preserved.'),
    'commerce.file_transfer': ('023-bp1-file-transfer', 'commerce-20261010-files-001', 'nigson-files', 'ADR-009: additive owned file transfer intent; existing migrations preserved.'),
    'commerce.carrier_cancellation': ('025-bp1-carrier-cancellation', 'commerce-20261016-carrier-001', 'nigson-carrier', 'ADR-014: additive owned cancellation/dispatch exclusion; prior migrations preserved.'),
    'integration.carrier_cancellation': ('023-bp1-carrier-cancellation', 'integration-20261016-carrier-001', 'nigson-carrier', 'ADR-014: additive owned cancellation checkpoint; prior migrations preserved.'),
    'commerce.wishlist_item': ('027-bp1-wishlist', 'commerce-20261117-wishlist', 'nigson-commerce', 'ADR-029: account-owned wishlist membership; previous migrations preserved.'),
}
SESSION_TABLES = {'commerce.spring_session', 'commerce.spring_session_attributes'}
ADDITIVE_CHANGES = {
    'commerce': ('043-bp3-quote-cart.yaml', '043-bp3-quote-cart.sql', '043-bp3-quote-cart-rollback.sql', 'commerce-20261018-001', 'nigson-platform', 'SELECT CASE WHEN current_user=\'nigson_commerce_migrator\' AND current_setting(\'server_version_num\')::int BETWEEN 180000 AND 189999 THEN 1 ELSE 0 END', 'BP3: bind Commerce carts immutably to quote revisions; preserve previous migrations.'),
}


def identifier(name):
    if len(name) <= 63:
        return name
    return name[:54] + '_' + hashlib.sha256(name.encode()).hexdigest()[:8]


def predicate(value):
    value = re.sub(r'\bIN \(([^)]+)\)', lambda m: 'IN (' + ','.join(
        item if re.fullmatch(r'-?\d+', item.strip()) else "'" + item.strip() + "'"
        for item in m[1].split(',')) + ')', value)
    return re.sub(r'=\s*([A-Z][A-Z0-9_]*|object|array)\b', r"='\1'", value)


def column(field, force_not_null=False):
    datatype = 'ai.' + field['type'] if field['type'].startswith('vector(') else field['type']
    result = f"{field['name']} {datatype}" + (' NOT NULL' if (force_not_null or not field['nullable']) else '')
    default = field['default']
    if default is not None:
        if default in ('{}', '[]'):
            default = "'" + default + "'::jsonb"
        elif not re.fullmatch(r'-?\d+(?:\.\d+)?|true|false|now\(\)|uuidv7\(\)', default):
            default = "'" + default + "'"
        result += ' DEFAULT ' + default
    return result


def rollback_sql(owner, statements):
    """Explicit additive rollback; populated tables fail closed before any drop."""
    tables = [re.match(r'CREATE TABLE ([\w.]+)', s)[1] for s in statements if s.startswith('CREATE TABLE ')]
    checks = [f"IF EXISTS (SELECT 1 FROM {t}) THEN RAISE EXCEPTION 'Populated table {t}: use expand/contract migration'; END IF;" for t in tables]
    result = ['DO $$ BEGIN ' + ' '.join(checks) + ' END $$;'] if checks else []
    for statement in reversed(statements):
        if statement.startswith('CREATE TABLE '):
            result.append('DROP TABLE ' + re.match(r'CREATE TABLE ([\w.]+)', statement)[1] + ';')
        elif statement.startswith('CREATE ') and 'INDEX ' in statement:
            result.append('DROP INDEX ' + owner + '.' + re.search(r'INDEX (\w+)', statement)[1] + ';')
        elif statement.startswith('ALTER TABLE '):
            match = re.match(r'ALTER TABLE ([\w.]+) ADD (COLUMN|CONSTRAINT) (\w+)', statement)
            if not match:
                raise ValueError('Missing additive rollback: ' + statement)
            result.append(f'ALTER TABLE {match[1]} DROP {match[2]} {match[3]};')
    return '\n\n'.join(result) + '\n'


def generate():
    tables = catalog()
    files = {}
    pandago_fields={'booking_reference','creation_generation','source_occurred_at','prepared_at','account_hash','result_body'}
    manifest = {'specification': '1.1.0', 'tables': tables}
    for owner in OWNERS:
        base = Path('database/changelog/ai') if owner == 'ai' else Path(f'services/{owner}/src/main/resources/db/changelog')
        sequence = 10
        for phase in range(1, 6):
            selected = {name: table for name, table in tables.items() if table['owner'] == owner and table['phase'] == phase and name not in SESSION_TABLES and name not in ADDITIVE_TABLES}
            groups = []
            # Platform creation is its own increment (BP5 for AI), before domain creation.
            for category, subset in [('platform', {n:t for n,t in selected.items() if t['module']=='platform'}),
                                     ('domain', {n:t for n,t in selected.items() if t['module']!='platform'})]:
                statements = []
                for fullname, table in subset.items():
                    name = fullname.split('.')[1]
                    # Preserve the originally released BP1 table DDL. A later
                    # additive migration relaxes this one field for API-190.
                    fields = [column(field, (fullname == 'experience.lead' and field['name'] == 'email') or (fullname == 'experience.inbound_message' and field['name'] == 'sender_ciphertext')) for field in table['fields'] if not (fullname in ('commerce.account_entitlement','experience.distributor_application') and field['name'] in ('partner_type','business_details')) and not (fullname == 'commerce.reward_entry' and field['name'] == 'available_at') and not (fullname == 'integration.carrier_booking' and field['name'] in pandago_fields)]
                    primary = [field['name'] for field in table['fields'] if field['primary']]
                    fields.append(f"CONSTRAINT {identifier(name+'_id_pk')} PRIMARY KEY ({','.join(primary)})")
                    for field in table['fields']:
                        if fullname in ('commerce.account_entitlement','experience.distributor_application') and field['name'] in ('partner_type','business_details'): continue
                        if fullname == 'integration.carrier_booking' and field['name'] in pandago_fields:
                            continue
                        if field['name'] == 'version':
                            fields.append(f"CONSTRAINT {identifier(name+'_version_ck')} CHECK (version >= 0)")
                        if field['type'] == 'uuid':
                            fields.append(f"CONSTRAINT {identifier(name+'_'+field['name']+'_nonnil_ck')} CHECK ({field['name']} <> '00000000-0000-0000-0000-000000000000'::uuid)")
                    # ADR-030 expands the current catalog through migration 028 only.
                    historical_checks = table['checks'].replace('segment IN (RETAIL,WHOLESALE,DISTRIBUTOR)', 'segment IN (RETAIL,DISTRIBUTOR)') if fullname == 'commerce.price_book' else table['checks']
                    checks = [predicate(value.strip()) for value in historical_checks.split(';') if value.strip() and not value.startswith('No additional')]
                    for index, check in enumerate(checks, 1):
                        fields.append(f"CONSTRAINT {identifier(name+'_rule_'+str(index)+'_ck')} CHECK ({check})")
                    if fullname == 'commerce.inventory_movement':
                        fields.append("CONSTRAINT inventory_movement_type_ck CHECK (movement_type IN ('RESERVE','SETTLE','RELEASE','DISPATCH','RETURN','ADJUST'))")
                    statements.append(f"CREATE TABLE {fullname} (\n    " + ',\n    '.join(fields) + '\n);')
                    privileges = 'SELECT, INSERT' if table['mutation'] == 'append-only' else 'SELECT, INSERT, UPDATE, DELETE'
                    statements.append(f'GRANT {privileges} ON {fullname} TO nigson_{owner}_app;')
                    if name == 'audit_record':
                        statements.append(f'GRANT SELECT ON {fullname} TO nigson_{owner}_audit;')
                if statements:
                    groups.append((category+'-tables', statements))
            statements = []
            for fullname, table in selected.items():
                name = fullname.split('.')[1]
                if fullname == 'commerce.product':
                    statements.append("ALTER TABLE commerce.product ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, coalesce(name,'') || ' ' || coalesce(description,''))) STORED;")
                if fullname == 'ai.knowledge_chunk':
                    statements.append("ALTER TABLE ai.knowledge_chunk ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, coalesce(section_title,'') || ' ' || coalesce(body,''))) STORED;")
                for key in table['keys'].split(';'):
                    match = re.fullmatch(r'(UQ|IX|GIN|HNSW)\((.*?)\)(?: WHERE (.*))?', key.strip())
                    if not match:
                        raise ValueError('Unrecognized key notation: '+fullname+': '+key)
                    kind, expression, where = match.groups()
                    slug = re.sub(r'[^a-z0-9]+','_',expression.lower()).strip('_')
                    index_name = identifier(name+'_'+slug+('_uq' if kind == 'UQ' else '_ix'))
                    if kind == 'UQ' and not where and '(' not in expression:
                        statements.append(f'ALTER TABLE {fullname} ADD CONSTRAINT {index_name} UNIQUE ({expression});')
                    else:
                        operator = {'GIN':' USING gin','HNSW':' USING hnsw'}.get(kind,'')
                        if kind == 'HNSW':
                            expression = expression.replace('vector_cosine_ops','ai.vector_cosine_ops')
                        extra = ' WITH (m=16, ef_construction=64)' if kind == 'HNSW' else ''
                        statements.append(f"CREATE {'UNIQUE ' if kind=='UQ' else ''}INDEX {index_name} ON {fullname}{operator} ({expression}){extra}" + (' WHERE '+predicate(where) if where else '')+';')
                for field in table['fields']:
                    if field['foreign']:
                        statements.append(f"CREATE INDEX {identifier(name+'_'+field['name']+'_fk_ix')} ON {fullname} ({field['name']});")
                if fullname == 'commerce.cart':
                    statements.append("CREATE UNIQUE INDEX cart_active_context_uq ON commerce.cart (party_id,coalesce(organization_id,'00000000-0000-0000-0000-000000000000'::uuid),market_id) WHERE status='ACTIVE';")
                if fullname == 'commerce.sku':
                    statements.append('CREATE INDEX sku_product_id_active_ix ON commerce.sku (product_id,active);')
                if fullname == 'commerce.product_market_eligibility':
                    statements.append('CREATE INDEX product_market_eligibility_market_id_product_id_ix ON commerce.product_market_eligibility (market_id,product_id);')
            if statements:
                groups.append(('indexes', statements))
            statements = []
            for fullname, table in tables.items():
                if table['owner'] != owner or fullname in SESSION_TABLES or fullname in ADDITIVE_TABLES:
                    continue
                for field in table['fields']:
                    if not field['foreign']:
                        continue
                    target = field['foreign'].split('.')
                    target_table = owner+'.'+target[0]
                    target_field = target[1] if len(target)>1 else 'id'
                    if target_table not in tables:
                        raise ValueError('Unknown FK target: '+target_table)
                    if max(table['phase'],tables[target_table]['phase']) != phase:
                        continue
                    name = fullname.split('.')[1]
                    fk = identifier(name+'_'+field['name']+'_fk')
                    statements.append(f"ALTER TABLE {fullname} ADD CONSTRAINT {fk} FOREIGN KEY ({field['name']}) REFERENCES {target_table} ({target_field}) ON DELETE {'CASCADE' if field['cascade'] else 'RESTRICT'};")
            if statements:
                groups.append(('constraints', statements))
            includes = []
            for kind, statements in groups:
                sequence += 1
                number = 10 if kind == 'platform-tables' else (phase + 1) * 10 + {'indexes':1, 'constraints':2}.get(kind, 0)
                stem = f'{number:03d}-bp{phase}-{kind}'
                change = f'{owner}-20261006-{sequence:03d}'
                sqlpath = base/(stem+'.sql')
                files[sqlpath] = '-- DATA-001: specification 1.1.0; reviewed owner-local DDL.\n' + '\n\n'.join(statements)+'\n'
                # Table rollback refuses to remove business evidence. No automatic
                # rollback is exposed by the migration CLI or application startup.
                files[base/(stem+'-rollback.sql')] = rollback_sql(owner, statements)
                guard = f"SELECT CASE WHEN current_user='nigson_{owner}_migrator' AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999"
                if owner == 'ai':
                    guard += " AND EXISTS (SELECT 1 FROM pg_extension WHERE extname='vector' AND extversion='0.8.2' AND extnamespace='ai'::regnamespace)"
                guard += " THEN 1 ELSE 0 END"
                payload = {'databaseChangeLog':[{'changeSet':{'id':change,'author':'nigson-platform','logicalFilePath':owner+'/'+stem+'.yaml',
                           'preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],
                           'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True}}],
                           'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
                files[base/(stem+'.yaml')] = json.dumps(payload,indent=2)+'\n'
                includes.append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}})
                if kind.endswith('tables'):
                    for fullname, table in selected.items():
                        if (table['module']=='platform') == (kind=='platform-tables'):
                            table['creation_changeset']=change
                            table['creation_file']=sqlpath.as_posix()
            chain = [] if phase==1 else [{'include':{'file':f'BP{phase-1}.yaml','relativeToChangelogFile':True}}]
            files[base/'releases'/f'BP{phase}.yaml'] = json.dumps({'databaseChangeLog':chain+includes},indent=2)+'\n'
    # New owned durability tables are separate increments; never rewrite applied DATA-001 DDL.
    deferred_includes = []
    for fullname in ADDITIVE_TABLES:
        table = tables[fullname]
        owner, name = fullname.split('.')
        base = Path(f'services/{owner}/src/main/resources/db/changelog')
        additive_columns = {'integration.notification_dispatch': {'command_hash','recipient_ciphertext','variables_ciphertext','context_key_revision','context_basis'}}
        fields = [column({**field,'type':'varchar(40)'} if fullname in ('commerce.carrier_cancellation','integration.carrier_cancellation') and field['name']=='reference' else field) for field in table['fields'] if field['name'] not in additive_columns.get(fullname,set())]
        fields.append(f'CONSTRAINT {name}_id_pk PRIMARY KEY (id)')
        if any(field['name'] == 'version' for field in table['fields']):
            fields.append(f'CONSTRAINT {name}_version_ck CHECK (version >= 0)')
        for field in table['fields']:
            if field['type'] == 'uuid':
                fields.append(f"CONSTRAINT {name}_{field['name']}_nonnil_ck CHECK ({field['name']} <> '00000000-0000-0000-0000-000000000000'::uuid)")
        checks = [check for check in table['checks'].split(';') if not (fullname == 'integration.notification_dispatch' and check.strip().startswith('staff context is all NULL'))]
        for i, check in enumerate(checks, 1):
            fields.append(f'CONSTRAINT {name}_rule_{i}_ck CHECK ({predicate(check.strip())})')
        statements = [f'CREATE TABLE {fullname} (\n    ' + ',\n    '.join(fields) + '\n);']
        privileges = 'SELECT, INSERT' if table['mutation'] == 'append-only' else 'SELECT, INSERT, DELETE' if table['mutation'] == 'set-membership' else 'SELECT, INSERT, UPDATE, DELETE'
        statements.append(f'GRANT {privileges} ON {fullname} TO nigson_{owner}_app;')
        for key in table['keys'].split(';'):
            match = re.fullmatch(r'(UQ|IX)\((.*?)\)(?: WHERE (.*))?', key.strip())
            if not match:
                raise ValueError('Unrecognized additive key: '+fullname+': '+key)
            kind, columns, where = match.groups()
            suffix = re.sub(r'[^a-z0-9]+', '_', columns.lower()).strip('_') + ('_uq' if kind == 'UQ' else '_ix')
            statements.append(f"CREATE {'UNIQUE ' if kind == 'UQ' else ''}INDEX {identifier(name+'_'+suffix)} ON {fullname} ({columns})" + (' WHERE '+predicate(where) if where else '') + ';')
        for field in table['fields']:
            if field['foreign']:
                target = field['foreign'].split('.')[0]
                deletion = 'CASCADE' if field['cascade'] else 'RESTRICT'
                statements.append(f"ALTER TABLE {fullname} ADD CONSTRAINT {name}_{field['name']}_fk FOREIGN KEY ({field['name']}) REFERENCES {owner}.{target} (id) ON DELETE {deletion};")
        stem, change, author, header = ADDITIVE_TABLES[fullname]
        files[base/(stem+'.sql')] = '-- '+header+'\n' + '\n\n'.join(statements)+'\n'
        files[base/(stem+'-rollback.sql')] = rollback_sql(owner, statements)
        guard = f"SELECT CASE WHEN current_user='nigson_{owner}_migrator' AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999 THEN 1 ELSE 0 END"
        payload = {'databaseChangeLog':[{'changeSet':{'id':change,'author':author,'logicalFilePath':owner+'/'+stem+'.yaml','preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True}}],'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
        files[base/(stem+'.yaml')] = json.dumps(payload,indent=2)+'\n'
        wrapper = base/'releases'/('BP'+str(table['phase'])+'.yaml')
        include = {'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}}
        if fullname == 'commerce.file_transfer':
            payload = json.loads(files[wrapper]); payload['databaseChangeLog'].append(include)
            files[wrapper] = json.dumps(payload,indent=2)+'\n'
        else:
            deferred_includes.append((wrapper, include))
    for owner, (yaml_name, sql_name, rollback_name, change_id, author, guard, header) in ADDITIVE_CHANGES.items():
        base = Path(f'services/{owner}/src/main/resources/db/changelog')
        migration = json.loads((base/yaml_name).read_text())
        migration['databaseChangeLog'][0]['changeSet'].update({'id':change_id,'author':author,'logicalFilePath':f'{owner}/{yaml_name}'})
        migration['databaseChangeLog'][0]['changeSet']['preConditions'][-1]['sqlCheck']['sql'] = guard
        migration['databaseChangeLog'][0]['changeSet']['changes'][0]['sqlFile'] = {'path':sql_name,'relativeToChangelogFile':True,'splitStatements':False}
        migration['databaseChangeLog'][0]['changeSet']['rollback'][0]['sqlFile'] = {'path':rollback_name,'relativeToChangelogFile':True,'splitStatements':False}
        files[base/yaml_name] = json.dumps(migration,indent=2)+'\n'
        release = base/'releases/BP3.yaml'
        wrapper = json.loads((release).read_text())
        if not any(item.get('include',{}).get('file') == '../'+yaml_name for item in wrapper['databaseChangeLog']):
            wrapper['databaseChangeLog'].append({'include':{'file':'../'+yaml_name,'relativeToChangelogFile':True}})
        files[release] = json.dumps(wrapper,indent=2)+'\n'
        files[base/sql_name] = (base/sql_name).read_text()
        files[base/rollback_name] = (base/rollback_name).read_text()
    tables['commerce.cart']['creation_changeset']='commerce-20261018-001'
    tables['commerce.cart']['creation_file']='services/commerce/src/main/resources/db/changelog/043-bp3-quote-cart.sql'
    # Explicitly approved country/currency metadata is an additive data changeset, not domain DDL.
    from nigeria import files as nigeria_files, BASE as nigeria_base, STEM as nigeria_stem
    files.update(nigeria_files())
    wrapper=nigeria_base/'releases'/'BP1.yaml'
    payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+nigeria_stem+'.yaml','relativeToChangelogFile':True}})
    files[wrapper]=json.dumps(payload,indent=2)+'\n'
    for wrapper, include in deferred_includes:
        payload=json.loads(files[wrapper])
        if include not in payload['databaseChangeLog']:payload['databaseChangeLog'].append(include)
        files[wrapper]=json.dumps(payload,indent=2)+'\n'
    # API-195 requires an immutable BP3 source revision on private quote carts.
    base=Path('services/commerce/src/main/resources/db/changelog');stem='043-bp3-quote-cart';change='commerce-20261018-001';owner='commerce'
    files[base/(stem+'.sql')] = (base/(stem+'.sql')).read_text()
    files[base/(stem+'-rollback.sql')] = (base/(stem+'-rollback.sql')).read_text()
    guard="SELECT CASE WHEN current_user='nigson_commerce_migrator' AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999 THEN 1 ELSE 0 END"
    payload={'databaseChangeLog':[{'changeSet':{'id':change,'author':'nigson-platform','logicalFilePath':owner+'/'+stem+'.yaml','preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True,'splitStatements':False}}],'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
    files[base/(stem+'.yaml')]=json.dumps(payload,indent=2)+'\n'
    wrapper=base/'releases/BP3.yaml';payload=json.loads(files[wrapper]);include={'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}}
    if include not in payload['databaseChangeLog']:payload['databaseChangeLog'].append(include)
    files[wrapper]=json.dumps(payload,indent=2)+'\n'
    # API-190 admits phone-only inbound leads without synthesizing email data.
    # The historical BP1 CREATE TABLE stays immutable; this is an additive change.
    stem='023-msg-001-lead-email-nullable';change='experience-20261016-023';owner='experience';base=Path('services/experience/src/main/resources/db/changelog')
    statements=['ALTER TABLE experience.lead ALTER COLUMN email DROP NOT NULL;']
    files[base/(stem+'.sql')]='-- ADR-019: Experience-owned phone-only verified inbound leads.\n'+'\n'.join(statements)+'\n'
    files[base/(stem+'-rollback.sql')]=("DO $$ BEGIN IF EXISTS (SELECT 1 FROM experience.lead WHERE email IS NULL) THEN RAISE EXCEPTION 'Cannot restore lead.email NOT NULL while phone-only inbound leads exist'; END IF; END $$;\nALTER TABLE experience.lead ALTER COLUMN email SET NOT NULL;\n")
    guard="SELECT CASE WHEN current_user='nigson_experience_migrator' AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999 THEN 1 ELSE 0 END"
    payload={'databaseChangeLog':[{'changeSet':{'id':change,'author':'nigson-platform','logicalFilePath':owner+'/'+stem+'.yaml','preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True}}],'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
    files[base/(stem+'.yaml')]=json.dumps(payload,indent=2)+'\n'
    wrapper=base/'releases'/'BP1.yaml';payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    stem='024-msg-001-inbound-retention';change='experience-20261016-024';statements=['ALTER TABLE experience.inbound_message ALTER COLUMN sender_ciphertext DROP NOT NULL;']
    files[base/(stem+'.sql')]='-- ADR-019: erase sender ciphertext at the explicit inbound retention boundary.\n'+'\n'.join(statements)+'\n'
    files[base/(stem+'-rollback.sql')]=("DO $$ BEGIN IF EXISTS (SELECT 1 FROM experience.inbound_message WHERE sender_ciphertext IS NULL) THEN RAISE EXCEPTION 'Cannot restore inbound sender ciphertext NOT NULL while retention-erased records exist'; END IF; END $$;\nALTER TABLE experience.inbound_message ALTER COLUMN sender_ciphertext SET NOT NULL;\n")
    payload={'databaseChangeLog':[{'changeSet':{'id':change,'author':'nigson-platform','logicalFilePath':'experience/'+stem+'.yaml','preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True}}],'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
    files[base/(stem+'.yaml')]=json.dumps(payload,indent=2)+'\n';payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    # API-193 staff replies need a private durable recipient and variables
    # envelope. Keep already-applied 024 DDL immutable and refuse populated rollback.
    owner='integration';base=Path('services/integration/src/main/resources/db/changelog');stem='025-msg-001-staff-reply-envelope';change='integration-20261017-msg-001-envelope'
    statements=[
        'ALTER TABLE integration.notification_dispatch ADD COLUMN command_hash char(64);',
        'ALTER TABLE integration.notification_dispatch ADD COLUMN recipient_ciphertext bytea;',
        'ALTER TABLE integration.notification_dispatch ADD COLUMN variables_ciphertext bytea;',
        'ALTER TABLE integration.notification_dispatch ADD COLUMN context_key_revision varchar(40);',
        'ALTER TABLE integration.notification_dispatch ADD COLUMN context_basis varchar(40);',
        "ALTER TABLE integration.notification_dispatch ADD CONSTRAINT notification_dispatch_staff_context_ck CHECK ((command_hash IS NULL AND recipient_ciphertext IS NULL AND variables_ciphertext IS NULL AND context_key_revision IS NULL AND context_basis IS NULL) OR (command_hash IS NOT NULL AND command_hash ~ '^[a-f0-9]{64}$' AND recipient_ciphertext IS NOT NULL AND octet_length(recipient_ciphertext) BETWEEN 29 AND 512 AND variables_ciphertext IS NOT NULL AND octet_length(variables_ciphertext) BETWEEN 29 AND 8192 AND context_key_revision IS NOT NULL AND context_key_revision ~ '^[A-Za-z0-9_-]{1,40}$' AND context_basis IS NOT NULL AND context_basis IN ('SIGNED_INBOUND_REQUEST','VERIFIED_DESTINATION')));"
    ]
    files[base/(stem+'.sql')]='-- ADR-020: encrypted staff-reply destination and variables stay Integration-owned.\n'+'\n'.join(statements)+'\n'
    files[base/(stem+'-rollback.sql')]=( "DO $$ BEGIN IF EXISTS (SELECT 1 FROM integration.notification_dispatch WHERE command_hash IS NOT NULL OR recipient_ciphertext IS NOT NULL OR variables_ciphertext IS NOT NULL OR context_key_revision IS NOT NULL OR context_basis IS NOT NULL) THEN RAISE EXCEPTION 'Populated staff-reply context: use expand/contract migration'; END IF; END $$;\n" + '\n'.join([f'ALTER TABLE integration.notification_dispatch DROP CONSTRAINT notification_dispatch_staff_context_ck;'] + [f'ALTER TABLE integration.notification_dispatch DROP COLUMN {column};' for column in ['context_basis','context_key_revision','variables_ciphertext','recipient_ciphertext','command_hash']])+'\n')
    guard="SELECT CASE WHEN current_user='nigson_integration_migrator' AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999 THEN 1 ELSE 0 END"
    payload={'databaseChangeLog':[{'changeSet':{'id':change,'author':'nigson-messaging','logicalFilePath':'integration/'+stem+'.yaml','preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True}}],'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
    files[base/(stem+'.yaml')]=json.dumps(payload,indent=2)+'\n';wrapper=base/'releases'/'BP1.yaml';payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    # Release reward availability as an additive BP2 column; preserve DATA-001 DDL.
    base=Path('services/commerce/src/main/resources/db/changelog');stem='033-bp2-reward-availability';change='commerce-20261018-reward-001'
    files[base/(stem+'.sql')]='-- COM-REWAR-001: keep held earnings unavailable until the configured eligibility time.\nALTER TABLE commerce.reward_entry ADD COLUMN available_at timestamptz NOT NULL DEFAULT now();\nCREATE INDEX reward_entry_available_ix ON commerce.reward_entry (party_id,currency_code,available_at);\n'
    files[base/(stem+'-rollback.sql')]=("DO $$ BEGIN IF EXISTS (SELECT 1 FROM commerce.reward_entry WHERE available_at>now()) THEN RAISE EXCEPTION 'Pending held reward entries: retain availability metadata'; END IF; END $$;\nDROP INDEX commerce.reward_entry_available_ix;\nALTER TABLE commerce.reward_entry DROP COLUMN available_at;\n")
    guard="SELECT CASE WHEN current_user='nigson_commerce_migrator' AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999 THEN 1 ELSE 0 END"
    payload={'databaseChangeLog':[{'changeSet':{'id':change,'author':'nigson-commerce','logicalFilePath':'commerce/'+stem+'.yaml','preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True,'splitStatements':False}}],'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
    files[base/(stem+'.yaml')]=json.dumps(payload,indent=2)+'\n';wrapper=base/'releases/BP2.yaml';payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    for name in SESSION_TABLES:
        tables[name]['creation_changeset'] = 'commerce-20261005-002'
        tables[name]['creation_file'] = 'services/commerce/src/main/resources/db/changelog/001-framework-sessions.sql'
    # Selected carrier restriction is additive: preserve applied migration checksums and historic rows.
    base=Path('services/commerce/src/main/resources/db/changelog');stem='026-bp1-selected-carrier';change='commerce-20261111-selected-carrier'
    files[base/(stem+'.sql')]=("-- Retain historic provider identities; new or updated quotes use only the selected carrier.\nALTER TABLE commerce.carrier_quote DROP CONSTRAINT carrier_quote_rule_1_ck;\nALTER TABLE commerce.carrier_quote ADD CONSTRAINT carrier_quote_rule_1_ck CHECK (provider='PANDAGO') NOT VALID;\nALTER TABLE commerce.carrier_quote ADD CONSTRAINT carrier_quote_selected_provider_ck CHECK (provider='PANDAGO') NOT VALID;\n")
    files[base/(stem+'-rollback.sql')]="DO $$ BEGIN RAISE EXCEPTION 'Carrier retirement requires a reviewed forward migration; automatic provider reactivation is forbidden'; END $$;\n"
    guard="SELECT CASE WHEN current_user='nigson_commerce_migrator' AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999 THEN 1 ELSE 0 END"
    payload={'databaseChangeLog':[{'changeSet':{'id':change,'author':'nigson-commerce','logicalFilePath':'commerce/'+stem+'.yaml','preConditions':[{'onFail':'HALT'},{'dbms':{'type':'postgresql'}},{'sqlCheck':{'expectedResult':'1','sql':guard}}],'changes':[{'sqlFile':{'path':stem+'.sql','relativeToChangelogFile':True}}],'rollback':[{'sqlFile':{'path':stem+'-rollback.sql','relativeToChangelogFile':True,'splitStatements':False}}]}}]}
    files[base/(stem+'.yaml')]=json.dumps(payload,indent=2)+'\n';wrapper=base/'releases/BP1.yaml';payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    base=Path('services/integration/src/main/resources/db/changelog')
    for suffix in ('.sql','-rollback.sql','.yaml'):
        path=base/('026-pandago-booking'+suffix); files[path]=(ROOT/path).read_text()
    wrapper=base/'releases/BP1.yaml'; payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../026-pandago-booking.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    # ADR-030: additive wholesale segment; never rewrite the applied BP1 constraint.
    base=Path('services/commerce/src/main/resources/db/changelog');stem='028-bp1-wholesale-segment'
    for suffix in ('.sql','-rollback.sql','.yaml'):
        path=base/(stem+suffix);files[path]=(ROOT/path).read_text()
    wrapper=base/'releases/BP1.yaml';payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    for owner,stem in [('commerce','046-bp3-partner-type'),('experience','043-bp3-partner-type'),('commerce','048-bp3-affiliate-partner'),('experience','044-bp3-affiliate-partner'),('commerce','054-bp3-affiliate-financial-guards')]:
        base=Path(f'services/{owner}/src/main/resources/db/changelog')
        for suffix in ('.sql','-rollback.sql','.yaml'):
            path=base/(stem+suffix);files[path]=(ROOT/path).read_text()
        wrapper=base/'releases/BP3.yaml';payload=json.loads(files[wrapper]);entry={'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}}
        if entry not in payload['databaseChangeLog']:payload['databaseChangeLog'].append(entry)
        files[wrapper]=json.dumps(payload,indent=2)+'\n'
    # ADR-033 widens current references without rewriting the original cancellation migrations.
    for owner,stem in [('commerce','037-bp1-cancellation-reference'),('integration','027-pandago-cancellation')]:
        base=Path(f'services/{owner}/src/main/resources/db/changelog')
        for suffix in ('.sql','-rollback.sql','.yaml'):
            path=base/(stem+suffix);files[path]=(ROOT/path).read_text()
        wrapper=base/'releases/BP1.yaml';payload=json.loads(files[wrapper]);payload['databaseChangeLog'].append({'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}});files[wrapper]=json.dumps(payload,indent=2)+'\n'
    # Hand-written additive migrations: kept verbatim (checksums preserved) and included by their release.
    for owner,stem,phase in [('experience','045-bp3-single-partner-path',3),('commerce','063-bp5-selected-cart-checkout',5),('commerce','064-bp1-return-reason-code',1),('commerce','065-bp1-address-delivery-coverage',1),('commerce','066-bp1-guest-checkout',1),('integration','028-bp1-order-email',1),('integration','029-bp1-order-email-requeue',1)]:
        base=Path(f'services/{owner}/src/main/resources/db/changelog')
        for suffix in ('.sql','-rollback.sql','.yaml'):
            path=base/(stem+suffix);files[path]=(ROOT/path).read_text()
        wrapper=base/f'releases/BP{phase}.yaml';payload=json.loads(files[wrapper]);entry={'include':{'file':'../'+stem+'.yaml','relativeToChangelogFile':True}}
        if entry not in payload['databaseChangeLog']:payload['databaseChangeLog'].append(entry)
        files[wrapper]=json.dumps(payload,indent=2)+'\n'
    files[Path('database/schema-manifest.json')] = json.dumps(manifest,indent=2,sort_keys=True)+'\n'
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check',action='store_true')
    args = parser.parse_args()
    for path, content in generate().items():
        target = ROOT/path
        if args.check:
            if not target.is_file() or target.read_text()!=content:
                raise SystemExit('Catalog artifact drift: '+str(path))
        else:
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_text(content)
    print('PASS: generated catalog matches reviewed migration artifacts' if args.check else 'Generated section-10 migration artifacts; database verification still required')


if __name__ == '__main__':
    main()
