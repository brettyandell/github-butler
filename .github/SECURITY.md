# Security

github-butler runs on your own computer. Its scripts send nothing anywhere except:

- `preview.mjs`: the text of the Markdown files you preview goes to `api.github.com` to be rendered, under your `gh` login. The browser also loads the Markdown stylesheet from `cdnjs.cloudflare.com` and the remote images your Markdown links to.
- `publish.ps1` / `publish.sh`: the repository and its settings go to GitHub, only in the stages you run with an explicit approval argument.

`scan.mjs`, `links.mjs`, `rehearse.mjs` and `fresh-repo.mjs` work only on local files.

## Reporting a problem

Please report a security problem privately through the repository's **Security** tab ("Report a vulnerability"), not in a public issue. Include what you ran, what you expected and what happened. If that button is not available, open an issue that only asks for a private contact, without any details of the problem.
