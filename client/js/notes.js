// The patch notes of this version, in both languages. They are shown in the app after an update, and scripts/notes.js
// puts the same text on the release page. Replace them with every release.
export const NOTES = {
  version: '1.1.2',
  en: {
    title: "What's new in White Rabbit 1.1.2",
    intro: 'A manual with one search box for everything, pictures above the channels, templates shared with the whole server, and cleaner camera backgrounds.',
    parts: [
      ['Manual and search', [
        'The app now has a manual, in English and French. Press your name, then Manual, or the question mark on a page of the settings. “Show me” opens the right page and points at the button.',
        'The search box at the top finds manual topics, settings and messages while you type. It forgives accents and small typos, and everything is searched on your device.',
        'Enter now opens the first result. To search the messages, press Shift+Enter or choose the last line.',
        'People who help run the server find an admin manual there too, in English.',
      ]],
      ['Pictures and templates', [
        'Communities, the server and each person can have a picture above the channels. The community’s comes first, then the server’s, then your own.',
        'Share a template with everyone on your server: in “Change the look”, press “Share with people here”. Your own picture only goes along if you tick it.',
      ]],
      ['Camera', [
        'Backgrounds follow your outline more closely, with less of the room around your hair and shoulders, and hide more of your chair. A dark chair behind dark clothes may still show.',
        'A new slider, “Edge around you”, decides between hiding more of the room and keeping more of you.',
      ]],
      ['Roles', [
        'Server roles and community roles now stand apart, each with a label, in a person’s menu and in the permissions window. The server role can be changed there too, by those who may.',
        'Roles that an earlier update copied from the server are marked, and can be merged or removed at any time.',
      ]],
      ['For the SuperAdmin', [
        'Under Updates, choose between releases and pre-releases, for the server and everyone’s apps. Automatic updates never install a pre-release.',
      ]],
      ['Stream Deck', [
        'Fixed: the “Send to Stream Deck” button was missing for everyone who did not have the plugin yet.',
        'Known problem: keys and dials can keep showing the white rabbit instead of their own picture. They still work, and restarting White Rabbit brings the pictures back. Version 1.1.3 will fix it.',
      ]],
    ],
  },
  fr: {
    title: 'Nouveautés de White Rabbit 1.1.2',
    intro: 'Un manuel avec un seul champ de recherche pour tout, des images au-dessus des salons, des modèles partagés avec tout le serveur, et des arrière-plans de caméra plus nets.',
    parts: [
      ['Manuel et recherche', [
        "L'app a maintenant un manuel, en français et en anglais. Appuyez sur votre nom, puis Manuel, ou sur le point d'interrogation d'une page des paramètres. « Montrer » ouvre la bonne page et désigne le bouton.",
        "Le champ de recherche en haut trouve les sujets du manuel, les paramètres et les messages pendant que vous écrivez. Les accents et les petites fautes de frappe ne gênent pas, et tout est cherché sur votre appareil.",
        'Entrée ouvre maintenant le premier résultat. Pour chercher dans les messages, appuyez sur Maj+Entrée ou choisissez la dernière ligne.',
        "Les personnes qui aident à gérer le serveur y trouvent aussi un manuel d'administration, en anglais.",
      ]],
      ['Images et modèles', [
        "Les communautés, le serveur et chaque personne peuvent avoir une image au-dessus des salons. Celle de la communauté passe d'abord, puis celle du serveur, puis la vôtre.",
        'Partagez un modèle avec tout votre serveur : dans « Changer le style », appuyez sur « Partager avec les gens d’ici ». Votre propre image n’est jointe que si vous cochez la case.',
      ]],
      ['Caméra', [
        'Les arrière-plans suivent mieux votre contour, avec moins de pièce visible autour des cheveux et des épaules, et cachent davantage votre chaise. Une chaise sombre derrière des vêtements sombres peut encore se voir.',
        'Un nouveau curseur, « Contour autour de vous », permet de cacher plus de la pièce ou de garder plus de vous.',
      ]],
      ['Rôles', [
        "Les rôles du serveur et ceux de la communauté sont maintenant séparés, chacun avec son titre, dans le menu d'une personne et dans la fenêtre des permissions. Les personnes autorisées peuvent aussi y changer le rôle du serveur.",
        "Les rôles qu'une mise à jour précédente avait copiés du serveur sont signalés, et peuvent être fusionnés ou supprimés à tout moment.",
      ]],
      ['Pour le SuperAdmin', [
        "Sous Mises à jour, choisissez entre les versions finales et les préversions, pour le serveur et les apps de tout le monde. Les mises à jour automatiques n'installent jamais de préversion.",
      ]],
      ['Stream Deck', [
        "Corrigé : le bouton « Envoyer au Stream Deck » manquait pour toutes les personnes qui n'avaient pas encore le plugin.",
        "Problème connu : des touches et des molettes peuvent continuer à montrer le lapin blanc au lieu de leur image. Elles marchent quand même, et relancer White Rabbit ramène les images. La version 1.1.3 le corrigera.",
      ]],
    ],
  },
};
