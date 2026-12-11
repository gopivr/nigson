import json
from pathlib import Path
import unittest
ROOT = Path(__file__).resolve().parents[2]
class PartyContracts(unittest.TestCase):
    def test_exact_owned_contracts(self):
        spec=json.loads((ROOT/'contracts/openapi/commerce.yaml').read_text())
        operations=[op for path in spec['paths'].values() for op in path.values()]
        self.assertEqual({op['operationId'] for op in operations},{f'API-{n:03}' for n in range(1,26)} | {'API-062','API-249','API-250','API-251','API-252','API-063','API-064','API-065','API-066','API-067','API-161','API-111', 'API-112', 'API-113', 'API-117', 'API-132', 'API-134', 'API-135', 'API-149', 'API-163', 'API-164', 'API-122', 'API-133', 'API-165', 'API-045', 'API-046', 'API-170', 'API-029', 'API-031', 'API-162', 'API-169', 'API-026', 'API-027', 'API-028', 'API-036', 'API-150', 'API-151', 'API-032', 'API-033', 'API-034', 'API-035', 'API-047', 'API-048', 'API-049', 'API-050', 'API-171', 'API-174', 'API-037', 'API-038', 'API-039', 'API-040', 'API-043', 'API-044', 'API-121', 'API-124', 'API-041', 'API-042', 'API-052', 'API-053', 'API-054', 'API-118', 'API-181', 'API-119', 'API-120', 'API-051', 'API-160', 'API-191', 'API-192', 'API-197', 'API-199', 'API-200', 'API-183', 'API-184', 'API-185', 'API-186', 'API-188', 'API-068','API-069','API-070','API-071','API-072','API-073','API-074','API-123','API-173','API-195','API-206','API-207','API-055','API-056','API-057','API-058','API-059','API-060','API-061','API-152','API-153','API-154','API-155','API-159','API-075','API-030','API-209','API-210','API-211','API-088','API-212','API-213','API-214','API-215','API-216','API-217','API-218','API-219','API-220','API-221','API-222','API-223','API-224','API-225','API-226','API-227','API-228','API-229','API-230','API-231','API-232','API-233','API-234','API-235','API-236','API-237','API-238','API-239','API-240','API-241','API-242','API-243','API-244','API-245','API-247','paystackWebhookCompatibility'})
        self.assertFalse(spec['components']['schemas']['ProfilePatch']['additionalProperties'])
        self.assertEqual(set(spec['components']['schemas']['ProfilePatch']['properties']),{'displayName','phone','locale'})
        self.assertNotIn('partyId',spec['components']['schemas']['AddressInput']['properties'])
        self.assertNotIn('content',spec['paths']['/api/v1/me/addresses/{id}']['delete']['responses']['204'])
        self.assertIn('201',spec['paths']['/api/v1/me/addresses']['post']['responses'])
    def test_closed_address_policy_schema(self):
        schema=json.loads((ROOT/'contracts/rules/address-rules.schema.json').read_text())
        self.assertFalse(schema['additionalProperties'])
        self.assertEqual(set(schema['required']),{'schemaVersion','requiredFields','postalPattern','regionCodes'})
        self.assertEqual(schema['properties']['schemaVersion'],{'const':1})
        self.assertTrue(schema['properties']['requiredFields']['uniqueItems'])
        self.assertEqual(schema['properties']['postalPattern']['anyOf'][0]['maxLength'],120)
