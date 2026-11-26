import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


class CustomerReviewsContractTest(unittest.TestCase):
    def test_customer_review_state_is_owner_scoped_and_minimal(self):
        spec = json.loads((ROOT / 'contracts/openapi/experience.yaml').read_text())
        operation = spec['paths']['/api/v1/me/reviews']['get']
        self.assertEqual(operation['operationId'], 'API-246')
        self.assertEqual(operation['security'], [{'workload': ['reviews.mine_WITH_SIGNED_CUSTOMER'], 'signedActor': []}])
        schema = spec['components']['schemas']['EngagementOwnReview']
        self.assertEqual(set(schema['properties']), {'id', 'productId', 'orderLineId', 'rating', 'state', 'version', 'createdAt'})
        self.assertNotIn('body', schema['properties'])
        self.assertNotIn('moderationReason', schema['properties'])
        route = next(item for item in json.loads((ROOT / 'contracts/security/workload-scopes.json').read_text()) if item['api'] == 'API-246')
        self.assertEqual((route['method'], route['path'], route['owner'], route['client']), ('GET', '/api/v1/me/reviews', 'experience', 'nigson-commerce'))

    def test_customer_order_line_exposes_product_reference(self):
        spec = json.loads((ROOT / 'contracts/openapi/commerce.yaml').read_text())
        line = spec['components']['schemas']['OrderLineDTO']
        self.assertIn('productId', line['required'])
        self.assertEqual(line['properties']['productId']['format'], 'uuid')

    def test_experience_security_allows_the_authenticated_owner_read(self):
        source = (ROOT / 'services/experience/src/main/java/com/nigson/experience/bootstrap/internal/PrivateSecurityConfiguration.java').read_text()
        self.assertIn('"/api/v1/me/reviews"', source)


if __name__ == '__main__':
    unittest.main()
