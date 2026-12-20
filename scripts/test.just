# Server integration tests require live services. To test individual sub-suites, run `just server::test`.
[doc('Run all test suites')]
[group('test')]
test: client::test server::test-unit server::test server::contracts
