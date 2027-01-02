# White Rabbit : questions et réponses

[English](FAQ.md)

## Avant de commencer

### Qu'est-ce que White Rabbit ?
Une discussion de groupe que vous faites tourner sur votre ordinateur ou votre serveur. Elle offre des communautés, des salons, des fils, des forums, des messages privés, la voix, la vidéo et le partage d'écran. On l'utilise dans un navigateur ou une application de bureau.

### Est-ce gratuit ?
Oui. Le serveur et les applications se téléchargent gratuitement, et rien n'y est à vendre.

### Puis-je l'essayer sans rien installer ?
Oui. La [démo en direct](https://demo.mylinuxbox.eu/try) vous donne un serveur rien qu'à vous, dont vous êtes SuperAdmin. Il est effacé à minuit, heure du Royaume-Uni. S'il reste inutilisé un moment, il peut être effacé plus tôt pour laisser la place à quelqu'un d'autre.

### De quoi ai-je besoin pour héberger un serveur ?
D'un ordinateur sous Windows, Linux ou macOS, ou de Docker. Il doit rester allumé tant que des gens utilisent la discussion. Pour accueillir des gens depuis internet, il vous faut aussi un nom de domaine.

### Combien de personnes peuvent l'utiliser ?
Cela dépend de votre ordinateur et de votre connexion. La vérification du serveur mesure les deux et recommande un nombre. Les appels fonctionnent bien jusqu'à 8 personnes environ.

### Quelles langues parle-t-il ?
Le français et l'anglais. Chaque personne choisit la sienne dans les paramètres de son compte.

## Comptes

### Pourquoi n'y a-t-il ni e-mail ni mot de passe ?
White Rabbit n'en a pas besoin. À l'inscription, vous recevez un numéro de compte tiré au hasard, et il suffit pour vous connecter.

### J'ai perdu mon numéro de compte. Puis-je le retrouver ?
Non, personne ne peut le retrouver, pas même la personne qui gère le serveur. Notez-le à la création du compte, car il n'est affiché qu'une fois. Si vous gérez le serveur et avez perdu le numéro du SuperAdmin, la commande `./white-rabbit owner` crée un nouveau SuperAdmin.

## Vie privée

### La personne qui gère le serveur peut-elle lire mes messages ?
Non. Les messages, les fichiers et les appels sont chiffrés sur votre appareil, et seules les personnes qui voient le salon reçoivent les clés.

### Que voit-elle, alors ?
Elle voit qui écrit, quand et dans quel salon, qui est dans quelle communauté, et le nom des communautés et des salons. Elle voit aussi l'adresse internet depuis laquelle vous vous connectez, même si White Rabbit ne l'enregistre pas. Les sons ajoutés à la soundboard ne sont pas chiffrés de bout en bout.

### Le chiffrement a-t-il été vérifié par des spécialistes ?
Il utilise la bibliothèque de chiffrement du projet Matrix, sans la modifier. La façon dont White Rabbit s'en sert n'a pas été auditée par un tiers indépendant.

### Le navigateur est-il aussi sûr que l'application de bureau ?
L'application de bureau est plus sûre. Dans un navigateur, la page vient du serveur à chaque fois, donc une personne malhonnête qui le gère pourrait la modifier. L'application de bureau n'utilise que sa propre copie.

### Pourquoi les nouveaux membres ne voient-ils pas les anciens messages ?
Ils n'en ont pas les clés. Un salon peut l'autoriser, pour les messages écrits après l'activation de cette option.

## Quand quelque chose ne marche pas

### Personne n'arrive à me rejoindre depuis internet. Que vérifier ?
Cliquez sur le bouton en forme de bouclier et ouvrez **Adresse**. Cette page teste chaque port et montre ce qui bloque : le programme, le pare-feu de l'ordinateur ou le routeur. Le plus souvent, il faut rediriger les ports vers votre ordinateur dans le routeur.

### Les messages passent, mais pas les appels. Pourquoi ?
Les appels ont leur propre port, UDP 3478 pour le premier serveur. Ouvrez-le dans le pare-feu et redirigez-le dans le routeur.

### Windows ou macOS affiche un avertissement. Est-ce normal ?
Oui. Les applications ne sont pas signées avec un certificat payant, donc le système affiche un avertissement la première fois. Ne les téléchargez que depuis la [page des versions](https://github.com/lapintong/white-rabbit/releases).

### Comment mettre à jour mon serveur ?
Cliquez sur le bouton en forme de bouclier et ouvrez la page des mises à jour. Un seul clic fait une sauvegarde, installe la nouvelle version et redémarre le serveur. Si la nouvelle version ne démarre pas, l'ancienne revient.

### Comment faire une sauvegarde ?
Arrêtez le serveur et copiez tout son dossier. Gardez cette copie privée, car elle peut contenir la clé de votre certificat.

### Où est le manuel ?
Dans l'app. Cliquez sur votre nom en bas à gauche et choisissez **Manuel**, ou écrivez un mot dans le champ de recherche en haut. Les personnes qui aident à gérer le serveur y trouvent aussi un manuel d'administration, en anglais.

### Où signaler un bug ou poser une autre question ?
Ouvrez un ticket sur [GitHub](https://github.com/lapintong/white-rabbit/issues). Le [guide complet](https://github.com/lapintong/white-rabbit#readme), en anglais, explique chaque fonction.
