-- name: GetUserByID :one
SELECT * FROM "User"
WHERE "id" = $1;

-- name: GetUserByEmail :one
SELECT * FROM "User"
WHERE "email" = $1;

-- name: ListUsers :many
SELECT * FROM "User"
ORDER BY "createdAt" DESC;
