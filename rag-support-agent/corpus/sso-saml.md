# Single Sign-On (SSO) with SAML

Single sign-on lets your team sign in through your identity provider, such as Okta, Microsoft Entra ID, or Google Workspace. SSO with SAML is available on the Business plan. Set it up from Settings, then Security, then Single Sign-On. You need admin access to your identity provider to complete setup.

## Setup steps

First, create a SAML application in your identity provider using the ACS URL and Entity ID shown on the Flowboard SSO settings page. Next, paste your identity provider's metadata URL or upload its metadata XML into Flowboard. Finally, test sign-in with one admin account before enforcing SSO for everyone. Keep at least one owner account with password sign-in until the test succeeds, so you cannot lock yourself out.

## Enforcing SSO

When enforcement is on, members must sign in through your identity provider; password sign-in is disabled for non-owner accounts. Owners keep password sign-in as a break-glass option. New members are provisioned automatically on first SSO sign-in with the Member role; admins can change roles afterwards.
