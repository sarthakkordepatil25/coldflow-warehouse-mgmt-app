// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Computer Graphics (CG) | Course Outcome: CO2
// File    : CO2_Transformations.cpp
// Purpose : 3D geometric transformations (Translation, Rotation, Scaling)
// =============================================================================

#if defined(__APPLE__)
#define GL_SILENCE_DEPRECATION
#include <OpenGL/gl.h>
#include <OpenGL/glu.h>
#include <GLUT/glut.h>
#else
#include <GL/freeglut.h>
#include <GL/gl.h>
#include <GL/glu.h>
#endif
#include <algorithm>
#include <cstdio>
#include <cstdlib>

static float moveX = 0.0f, moveZ = 0.0f;
static float sceneAngle = 25.0f;
static float sceneScale = 1.0f;

static void drawText(float x, float y, const char* s) {
    glRasterPos2f(x, y);
    for (int i = 0; s[i] != '\0'; ++i) {
        glutBitmapCharacter(GLUT_BITMAP_8_BY_13, s[i]);
    }
}

static void drawTransformedPallet() {
    glPushMatrix();
    glTranslatef(moveX, 0.0f, moveZ);
    glRotatef(sceneAngle, 0.0f, 1.0f, 0.0f);
    glScalef(sceneScale, sceneScale, sceneScale);

    // Wooden pallet base
    glColor3f(0.55f, 0.35f, 0.14f);
    glPushMatrix();
    glScalef(2.4f, 0.22f, 1.8f);
    glutSolidCube(1.0);
    glPopMatrix();

    // Stacked cold-chain cargo crates
    glColor3f(0.15f, 0.65f, 0.92f);
    glPushMatrix();
    glTranslatef(-0.55f, 0.56f, 0.0f);
    glScalef(0.95f, 0.9f, 1.3f);
    glutSolidCube(1.0);
    glPopMatrix();

    glColor3f(0.12f, 0.78f, 0.52f);
    glPushMatrix();
    glTranslatef(0.55f, 0.56f, 0.0f);
    glScalef(0.95f, 0.9f, 1.3f);
    glutSolidCube(1.0);
    glPopMatrix();

    glPopMatrix();
}

static void display() {
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
    int w = glutGet(GLUT_WINDOW_WIDTH), h = std::max(1, glutGet(GLUT_WINDOW_HEIGHT));

    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    gluPerspective(45.0, (double)w / h, 1.0, 50.0);

    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();
    glTranslatef(0.0f, -0.5f, -7.5f);
    glRotatef(18.0f, 1.0f, 0.0f, 0.0f);

    drawTransformedPallet();

    // 2D HUD
    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    gluOrtho2D(0, w, 0, h);
    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();
    glDisable(GL_DEPTH_TEST);

    char buf[192];
    std::snprintf(buf, sizeof(buf),
                  "CO2 Transformations | Translate:(%.2f, %.2f) | Rotate:%.1f deg | Scale:%.2fx",
                  moveX, moveZ, sceneAngle, sceneScale);
    glColor3f(0.22f, 0.74f, 0.97f);
    drawText(18, h - 26, buf);
    glColor3f(0.85f, 0.90f, 0.95f);
    drawText(18, 22, "Controls: W/S/A/D Translate | Q/E Rotate | +/- Scale | R Reset | ESC Exit");

    glEnable(GL_DEPTH_TEST);
    glutSwapBuffers();
}

static void keyboard(unsigned char key, int, int) {
    switch (key) {
        case 'w': case 'W': moveZ -= 0.25f; break;
        case 's': case 'S': moveZ += 0.25f; break;
        case 'a': case 'A': moveX -= 0.25f; break;
        case 'd': case 'D': moveX += 0.25f; break;
        case 'q': case 'Q': sceneAngle += 5.0f; break;
        case 'e': case 'E': sceneAngle -= 5.0f; break;
        case '+': case '=': sceneScale = std::min(2.0f, sceneScale + 0.08f); break;
        case '-': sceneScale = std::max(0.4f, sceneScale - 0.08f); break;
        case 'r': case 'R': moveX = moveZ = 0.0f; sceneAngle = 25.0f; sceneScale = 1.0f; break;
        case 27: std::exit(0);
    }
    glutPostRedisplay();
}

int main(int argc, char** argv) {
    glutInit(&argc, argv);
    glutInitDisplayMode(GLUT_DOUBLE | GLUT_RGB | GLUT_DEPTH);
    glutInitWindowSize(960, 640);
    glutCreateWindow("ColdFlow CG CO2 - 3D Geometric Transformations");
    glClearColor(0.04f, 0.06f, 0.10f, 1.0f);
    glEnable(GL_DEPTH_TEST);
    glutDisplayFunc(display);
    glutKeyboardFunc(keyboard);
    glutMainLoop();
    return 0;
}
