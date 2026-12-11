# Build the manual

Run from the ResaleFlow checkout with uv.

```sh
uv run --project manual/build --locked mkdocs build --strict
uv run --project manual/build --locked mkdocs serve --dev-addr 0.0.0.0:3137
```

The first command writes `.resaleflow/manual-site/`. The second serves from the checkout for development. The docs build never connects to the workbench. Where the docs are deployed persistently, serve only the generated site directory.

Edit the Markdown under `manual/` and update `mkdocs.yml` when adding pages. Source images and practice fixtures are relative links to the verified files already in the repository. Use git checkouts that preserve symlinks.
