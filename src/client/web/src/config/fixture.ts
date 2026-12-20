export const VALID = `domain = "example.com"
host = "shop"
dev = { http = 8080, db = 8000, grpc = 50051 }
prod = { http = 8180, db = 8100, grpc = 51051 }
[apps]
web = 5173
admin = 5174
`;
