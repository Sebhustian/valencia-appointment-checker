#!/usr/bin/env bash
set -euo pipefail

repo_name="${1:-valencia-appointment-checker}"
owner="$(gh api user --jq .login)"
repo="${owner}/${repo_name}"
origin_url="$(git remote get-url origin 2>/dev/null || true)"

if [[ -n "$origin_url" && "$origin_url" != *"github.com/${repo}.git" && "$origin_url" != *"github.com/${repo}" ]]; then
  printf 'The existing origin remote points elsewhere; stopping before publishing.\n' >&2
  exit 1
fi

read_secret() {
  local prompt="$1" variable="$2" value
  printf '%s: ' "$prompt" >&2
  IFS= read -r -s value
  printf '\n' >&2
  printf -v "$variable" '%s' "$value"
}

read_secret 'NIE (ICP_NIE)' nie
read_secret 'Full name (ICP_FULL_NAME)' full_name
read_secret 'Nationality as shown by portal, e.g. EEUU (ICP_NATIONALITY)' nationality
read_secret 'Phone (ICP_PHONE)' phone
read_secret 'Email (ICP_EMAIL)' email
read_secret 'Gmail app password for confirmation email (optional; press Enter to skip)' gmail_password

for pair in "ICP_NIE:$nie" "ICP_FULL_NAME:$full_name" "ICP_NATIONALITY:$nationality" "ICP_PHONE:$phone" "ICP_EMAIL:$email"; do
  key="${pair%%:*}"
  value="${pair#*:}"
  if [[ -z "$value" ]]; then
    printf 'Missing required value for %s; no secrets were published.\n' "$key" >&2
    exit 1
  fi
done

if gh repo view "$repo" >/dev/null 2>&1; then
  visibility="$(gh api "repos/${repo}" --jq .visibility)"
  if [[ "$visibility" != 'public' ]]; then
    printf 'The repository already exists but is not public; stopping without changing its visibility.\n' >&2
    exit 1
  fi
else
  gh repo create "$repo" --public
fi

if git rev-parse --verify HEAD >/dev/null 2>&1; then
  printf 'This folder already has Git history; stopping so existing history is not published.\n' >&2
  exit 1
fi
if ! git diff --cached --quiet; then
  printf 'The Git index already contains staged files; stopping before publishing them.\n' >&2
  exit 1
fi

files=(.gitignore README.md package.json src/check-appointment.mjs .github/workflows/valencia-appointment.yml scripts/publish-and-configure.sh)
git add -- "${files[@]}"
git commit -m 'Add scheduled Valencia appointment checker'

if [[ -z "$origin_url" ]]; then
  git remote add origin "https://github.com/${repo}.git"
fi

git push -u origin HEAD

set_secret() {
  local key="$1" value="$2"
  printf '%s' "$value" | gh secret set "$key" --repo "$repo"
}

set_secret ICP_NIE "$nie"
set_secret ICP_FULL_NAME "$full_name"
set_secret ICP_NATIONALITY "$nationality"
set_secret ICP_PHONE "$phone"
set_secret ICP_EMAIL "$email"
if [[ -n "$gmail_password" ]]; then
  set_secret GMAIL_APP_PASSWORD "$gmail_password"
fi

unset nie full_name nationality phone email gmail_password value
printf '\nPublished generic workflow to https://github.com/%s\n' "$repo"
printf 'Add or review repository secrets under Settings > Secrets and variables > Actions.\n'
